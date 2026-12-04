import { timingSafeEqual } from 'node:crypto';
import {
  DEFAULT_KAIROGEN_PLAN,
  KAIROGEN_PLANS,
  KAIROGEN_READ_TOOLS,
  KAIROGEN_TOOLS,
  type KairogenCredits,
  type KairogenPlan,
  type KairogenPendingAuthorization,
  type KairogenStatus,
  type KairogenTool,
  type KairogenToolName,
} from '@wings/shared';
import { and, eq, isNull, sql } from 'drizzle-orm';
import type { Database } from '../../../db/client.js';
import { employees, integrationConnections, WINGS_TENANT_ID } from '../../../db/schema/index.js';
import { McpClient, McpError, type McpToolResult } from '../../../lib/mcp-client/index.js';
import type { Env } from '../../../env.js';
import { createSecretBox, type SecretBox } from '../../../lib/secret-box.js';
import {
  KAIROGEN_MCP_ENDPOINT,
  OAuthError,
  discover,
  exchangeCode,
  pollDeviceFlow,
  refreshTokens,
  registerClient,
  revokeToken,
  startCodeFlow,
  startDeviceFlow,
  type TokenSet,
} from './oauth.js';

/**
 * The system's one connection to Kairogen.
 *
 * Tokens exist in three places only: Kairogen, the encrypted columns of
 * `integration_connections`, and the memory of the request that is using them.
 * They are never returned by a function here, never logged, never handed to
 * the browser or to a language model.
 */

export const PROVIDER = 'kairogen';
/** The one company the system serves today; every connection row is read with it. */
export const TENANT = WINGS_TENANT_ID;
/** Refresh this long before the access token expires. */
const REFRESH_MARGIN_MS = 60_000;

export interface KairogenDeps {
  db: Database;
  box: SecretBox;
  fetch: typeof fetch;
  /** APP_BASE_URL + /api/integrations/kairogen/callback */
  redirectUri: string;
  /** KAIROGEN_CLIENT_ID, when registration by hand was needed. */
  configuredClientId?: string;
  now?: () => Date;
  /** Tests shorten the wait before a read is tried again (KAIROGEN_TRANSIENT_RETRY_MS). */
  transientRetryMs?: number;
}

interface StoredPending extends KairogenPendingAuthorization {
  /** The device code or the PKCE verifier, encrypted. */
  secretEnc: string;
  /** Code flow: compared with the `state` that comes back. */
  state: string | null;
  startedBy: string;
  /** Device flow: no check of the token endpoint before this instant. */
  nextPollAt: string | null;
}

/**
 * The connection's dependencies from the app's own. Null without
 * INTEGRATIONS_ENCRYPTION_KEY: whoever needs Kairogen then answers 503.
 */
export function kairogenDepsOf(wings: {
  db: Database;
  env: Env;
  kairogenFetch?: typeof fetch;
}): KairogenDeps | null {
  if (!wings.env.INTEGRATIONS_ENCRYPTION_KEY) return null;
  return {
    db: wings.db,
    box: createSecretBox(wings.env.INTEGRATIONS_ENCRYPTION_KEY),
    fetch: wings.kairogenFetch ?? fetch,
    redirectUri: `${wings.env.APP_BASE_URL}/api/integrations/kairogen/callback`,
    configuredClientId: wings.env.KAIROGEN_CLIENT_ID,
  };
}

type Row = typeof integrationConnections.$inferSelect;

const nowOf = (deps: KairogenDeps) => deps.now?.() ?? new Date();

/**
 * Constant-time comparison of two secrets. The length guard is on the same unit
 * on both sides (UTF-8 bytes): a multibyte character would pass a `string.length`
 * guard and make `timingSafeEqual` throw on buffers of different sizes.
 */
function sameSecret(given: string, expected: string): boolean {
  const a = Buffer.from(given);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

async function row(db: Database): Promise<Row | null> {
  const found = await db.query.integrationConnections.findFirst({
    where: and(
      eq(integrationConnections.tenantId, TENANT),
      eq(integrationConnections.provider, PROVIDER),
    ),
  });
  return found ?? null;
}

type Tx = Parameters<Parameters<Database['transaction']>[0]>[0];

async function upsert(db: Database | Tx, values: Partial<Row>, now: Date): Promise<void> {
  await db
    .insert(integrationConnections)
    .values({ tenantId: TENANT, provider: PROVIDER, ...values, updatedAt: now })
    .onConflictDoUpdate({
      target: [integrationConnections.tenantId, integrationConnections.provider],
      set: { ...values, updatedAt: now },
    });
}

function clientOf(
  deps: KairogenDeps,
  stored: Row,
): { clientId: string; clientSecret: string | null } {
  if (!stored.clientId) throw new OAuthError('token_refused', 'Cliente não registrado.');
  return {
    clientId: stored.clientId,
    clientSecret: stored.clientSecretEnc ? deps.box.open(stored.clientSecretEnc) : null,
  };
}

function tokenColumns(deps: KairogenDeps, tokens: TokenSet): Partial<Row> {
  return {
    accessTokenEnc: deps.box.seal(tokens.accessToken),
    refreshTokenEnc: tokens.refreshToken ? deps.box.seal(tokens.refreshToken) : null,
    accessExpiresAt: tokens.expiresAt,
    ...(tokens.scopes.length > 0 ? { scopes: tokens.scopes } : {}),
  };
}

// ---------------------------------------------------------------------------
// Connecting
// ---------------------------------------------------------------------------

/** The client id to authorize with: the configured one, the stored one, or a fresh registration. */
async function ensureClient(deps: KairogenDeps, stored: Row | null, now: Date) {
  const server = await discover(deps.fetch);
  if (deps.configuredClientId) {
    if (stored?.clientId !== deps.configuredClientId) {
      await upsert(deps.db, { clientId: deps.configuredClientId, clientSecretEnc: null }, now);
    }
    return { server, client: { clientId: deps.configuredClientId, clientSecret: null } };
  }
  if (stored?.clientId) return { server, client: clientOf(deps, stored) };

  // The row exists before the registration, so two first clicks both find it and
  // only the first client id stored wins; the device code of the other flow is
  // never sent with a client id the row no longer holds.
  await deps.db
    .insert(integrationConnections)
    .values({ tenantId: TENANT, provider: PROVIDER, updatedAt: now })
    .onConflictDoNothing({
      target: [integrationConnections.tenantId, integrationConnections.provider],
    });
  const registered = await registerClient(deps.fetch, server, deps.redirectUri);
  const sealed = registered.clientSecret ? deps.box.seal(registered.clientSecret) : null;
  const [claimed] = await deps.db
    .update(integrationConnections)
    .set({ clientId: registered.clientId, clientSecretEnc: sealed, updatedAt: now })
    .where(
      and(
        eq(integrationConnections.tenantId, TENANT),
        eq(integrationConnections.provider, PROVIDER),
        isNull(integrationConnections.clientId),
      ),
    )
    .returning();
  if (claimed?.clientId) {
    return {
      server,
      client: { clientId: claimed.clientId, clientSecret: registered.clientSecret },
    };
  }
  // Another click stored its id while this one was registering: use that one.
  const settled = await row(deps.db);
  if (!settled?.clientId) throw new OAuthError('registration_refused', 'Cliente não registrado.');
  return { server, client: clientOf(deps, settled) };
}

/**
 * Starts an authorization. Device flow by default; when Kairogen refuses it for
 * this client, the caller may ask again with `code`.
 */
export async function startConnection(
  deps: KairogenDeps,
  input: { flow: 'device' | 'code'; employeeId: string },
): Promise<void> {
  const now = nowOf(deps);
  const current = await row(deps.db);
  // A working connection is not thrown away by a click: the working tokens would
  // stop answering until the new flow finished or expired.
  if (current?.state === 'connected') {
    throw new OAuthError(
      'already_connected',
      'A conta já está conectada. Desconecte antes de conectar de novo.',
    );
  }
  // Tokens left by an abandoned flow are not kept as a second, unusable copy.
  if (current && (current.accessTokenEnc || current.refreshTokenEnc)) await disconnect(deps);
  const { server, client } = await ensureClient(deps, await row(deps.db), now);

  let pending: StoredPending;
  if (input.flow === 'device') {
    const device = await startDeviceFlow(deps.fetch, server, client.clientId, now);
    pending = {
      flow: 'device',
      userCode: device.userCode,
      verificationUri: device.verificationUri,
      verificationUriComplete: device.verificationUriComplete,
      authorizationUrl: null,
      expiresAt: device.expiresAt.toISOString(),
      intervalSeconds: device.intervalSeconds,
      secretEnc: deps.box.seal(device.deviceCode),
      state: null,
      startedBy: input.employeeId,
      nextPollAt: new Date(now.getTime() + device.intervalSeconds * 1000).toISOString(),
    };
  } else {
    const code = startCodeFlow(server, client.clientId, deps.redirectUri);
    pending = {
      flow: 'code',
      userCode: null,
      verificationUri: null,
      verificationUriComplete: null,
      authorizationUrl: code.authorizationUrl,
      expiresAt: new Date(now.getTime() + 10 * 60_000).toISOString(),
      intervalSeconds: 0,
      secretEnc: deps.box.seal(code.codeVerifier),
      state: code.state,
      startedBy: input.employeeId,
      nextPollAt: null,
    };
  }
  await upsert(deps.db, { state: 'pending', pending, lastError: null }, now);
}

async function finishConnection(
  deps: KairogenDeps,
  tokens: TokenSet,
  employeeId: string,
  now: Date,
): Promise<void> {
  await upsert(
    deps.db,
    {
      ...tokenColumns(deps, tokens),
      state: 'connected',
      pending: null,
      lastError: null,
      connectedBy: employeeId,
      connectedAt: now,
    },
    now,
  );
  // What the server offers this account, read once while the token is fresh.
  await describeServer(deps).catch(() => undefined);
}

export type PollOutcome =
  'connected' | 'pending' | 'too_soon' | 'expired' | 'denied' | 'nothing_pending';

/**
 * One check of the token endpoint, never sooner than the server asked.
 * `startedBy` is who began the flow, so the audit records the same person the card does.
 */
export async function pollConnection(
  deps: KairogenDeps,
): Promise<{ outcome: PollOutcome; startedBy: string | null }> {
  const now = nowOf(deps);
  const stored = await row(deps.db);
  const pending = stored?.pending as StoredPending | null | undefined;
  if (!stored || stored.state !== 'pending' || !pending || pending.flow !== 'device') {
    return { outcome: 'nothing_pending', startedBy: null };
  }
  if (new Date(pending.expiresAt) <= now) {
    await upsert(deps.db, { state: 'disconnected', pending: null, lastError: 'expired' }, now);
    return { outcome: 'expired', startedBy: pending.startedBy };
  }
  if (pending.nextPollAt && new Date(pending.nextPollAt) > now) {
    return { outcome: 'too_soon', startedBy: pending.startedBy };
  }

  const server = await discover(deps.fetch);
  try {
    const tokens = await pollDeviceFlow(
      deps.fetch,
      server,
      clientOf(deps, stored),
      deps.box.open(pending.secretEnc),
      now,
    );
    await finishConnection(deps, tokens, pending.startedBy, now);
    return { outcome: 'connected', startedBy: pending.startedBy };
  } catch (error) {
    if (!(error instanceof OAuthError)) throw error;
    if (error.code === 'authorization_pending' || error.code === 'slow_down') {
      // RFC 8628: on slow_down the interval grows by five seconds, for good.
      const interval = pending.intervalSeconds + (error.code === 'slow_down' ? 5 : 0);
      await upsert(
        deps.db,
        {
          pending: {
            ...pending,
            intervalSeconds: interval,
            nextPollAt: new Date(now.getTime() + interval * 1000).toISOString(),
          },
        },
        now,
      );
      return { outcome: 'pending', startedBy: pending.startedBy };
    }
    const outcome = error.code === 'denied' ? 'denied' : 'expired';
    await upsert(deps.db, { state: 'disconnected', pending: null, lastError: outcome }, now);
    return { outcome, startedBy: pending.startedBy };
  }
}

/**
 * The browser came back from Kairogen with a code. Answers who started the flow,
 * so the audit names the same person the card's `connectedBy` does.
 */
export async function completeCodeFlow(
  deps: KairogenDeps,
  input: { code: string; state: string; issuer?: string },
): Promise<string> {
  const now = nowOf(deps);
  const stored = await row(deps.db);
  const pending = stored?.pending as StoredPending | null | undefined;
  if (!stored || stored.state !== 'pending' || !pending || pending.flow !== 'code') {
    throw new OAuthError('invalid_grant', 'Nenhuma autorização em andamento.');
  }
  const server = await discover(deps.fetch);
  // `state` ties the answer to the request we made; `iss` to the server we asked.
  // `state` is secret, so it is compared in constant time, never byte by byte.
  if (pending.state === null || !sameSecret(input.state, pending.state)) {
    throw new OAuthError('invalid_grant', 'A resposta não corresponde ao pedido feito.');
  }
  // Kairogen always sends `iss` (`authorization_response_iss_parameter_supported`),
  // so a missing one means the answer was not from it, or was stripped on the way.
  if (input.issuer === undefined || input.issuer !== server.issuer) {
    throw new OAuthError('invalid_grant', 'A resposta veio de outro servidor.');
  }
  if (new Date(pending.expiresAt) <= now) {
    await upsert(deps.db, { state: 'disconnected', pending: null, lastError: 'expired' }, now);
    throw new OAuthError('expired', 'A autorização expirou. Comece de novo.');
  }
  try {
    const tokens = await exchangeCode(
      deps.fetch,
      server,
      clientOf(deps, stored),
      {
        code: input.code,
        codeVerifier: deps.box.open(pending.secretEnc),
        redirectUri: deps.redirectUri,
      },
      now,
    );
    await finishConnection(deps, tokens, pending.startedBy, now);
    return pending.startedBy;
  } catch (error) {
    await upsert(
      deps.db,
      { state: 'disconnected', pending: null, lastError: 'token_refused' },
      now,
    );
    throw error;
  }
}

export async function disconnect(deps: KairogenDeps): Promise<{ revoked: boolean }> {
  const now = nowOf(deps);
  const stored = await row(deps.db);
  let revoked = false;
  if (stored?.clientId && (stored.refreshTokenEnc || stored.accessTokenEnc)) {
    try {
      const server = await discover(deps.fetch);
      const token = deps.box.open((stored.refreshTokenEnc ?? stored.accessTokenEnc) as string);
      revoked = await revokeToken(deps.fetch, server, clientOf(deps, stored), token);
    } catch {
      // Forgetting the tokens must not depend on Kairogen being reachable.
    }
  }
  await upsert(
    deps.db,
    {
      state: 'disconnected',
      accessTokenEnc: null,
      refreshTokenEnc: null,
      accessExpiresAt: null,
      pending: null,
      scopes: [],
      tools: [],
      protocolVersion: null,
      lastError: null,
      connectedBy: null,
      connectedAt: null,
    },
    now,
  );
  return { revoked };
}

// ---------------------------------------------------------------------------
// Using the connection
// ---------------------------------------------------------------------------

/**
 * A valid access token, refreshed when it is about to expire. The refresh runs
 * under a lock on the connection row: two requests at once must not both spend
 * a refresh token that Kairogen rotates on use.
 */
async function accessToken(deps: KairogenDeps, force = false): Promise<string> {
  // The transaction RETURNS its verdict instead of throwing it: a throw would
  // roll back the very update that records the connection as lost.
  const verdict = await deps.db.transaction(
    async (tx): Promise<{ token: string } | { failure: McpError }> => {
      await tx.execute(
        sql`select id from integration_connections where tenant_id = ${TENANT} and provider = ${PROVIDER} for update`,
      );
      const stored = await tx.query.integrationConnections.findFirst({
        where: and(
          eq(integrationConnections.tenantId, TENANT),
          eq(integrationConnections.provider, PROVIDER),
        ),
      });
      if (!stored || stored.state !== 'connected' || !stored.accessTokenEnc) {
        return { failure: new McpError('unauthorized', 'O Kairogen não está conectado.') };
      }
      const now = nowOf(deps);
      const fresh =
        stored.accessExpiresAt === null ||
        stored.accessExpiresAt.getTime() - now.getTime() > REFRESH_MARGIN_MS;
      if (fresh && !force) return { token: deps.box.open(stored.accessTokenEnc) };

      const lost = async (reason: string) => {
        await tx
          .update(integrationConnections)
          .set({ state: 'needs_reconnect', lastError: reason, updatedAt: now })
          .where(eq(integrationConnections.id, stored.id));
        return { failure: new McpError('unauthorized', 'A conexão com o Kairogen expirou.') };
      };
      if (!stored.refreshTokenEnc) return lost('no_refresh_token');
      try {
        const tokens = await refreshTokens(
          deps.fetch,
          await discover(deps.fetch),
          clientOf(deps, stored),
          deps.box.open(stored.refreshTokenEnc),
          now,
        );
        await tx
          .update(integrationConnections)
          .set({ ...tokenColumns(deps, tokens), lastError: null, updatedAt: now })
          .where(eq(integrationConnections.id, stored.id));
        return { token: tokens.accessToken };
      } catch (error) {
        if (!(error instanceof OAuthError)) throw error;
        // Kairogen being down is not a reason to throw the connection away.
        if (error.code === 'unavailable' || error.code === 'discovery_failed') {
          return { failure: new McpError('unavailable', 'O Kairogen não respondeu.') };
        }
        return lost('refresh_refused');
      }
    },
  );
  if ('failure' in verdict) throw verdict.failure;
  return verdict.token;
}

function mcp(deps: KairogenDeps, forceRefresh: { next: boolean }): McpClient {
  return new McpClient({
    endpoint: KAIROGEN_MCP_ENDPOINT,
    fetch: deps.fetch,
    getAccessToken: () => {
      const force = forceRefresh.next;
      forceRefresh.next = false;
      return accessToken(deps, force);
    },
  });
}

/**
 * Kairogen's own upstream failing, as it reports it inside a tool answer
 * ("Kairogen API error (500): [INTERNAL_ERROR] …"): worth one more try after a
 * short wait. A validation error (400) is not.
 */
const TRANSIENT_TOOL_ERROR = /\((5\d\d)\)|\[INTERNAL_ERROR\]|timed? ?out|temporarily unavailable/i;

/** The wait before trying a read again after Kairogen reported its own failure. */
export const KAIROGEN_TRANSIENT_RETRY_MS = 1500;

/**
 * Calls one of the eight tools. A 401 is answered once with a forced refresh —
 * a token can be revoked before its time — and only for tools that read: a
 * generation is never sent twice. A read that Kairogen answers with its own
 * server error is tried once more after KAIROGEN_TRANSIENT_RETRY_MS; if it
 * fails again, it is reported as Kairogen being unavailable, not as a refusal.
 */
export async function callKairogen(
  deps: KairogenDeps,
  tool: KairogenToolName,
  args: Record<string, unknown> = {},
  options: { timeoutMs?: number } = {},
): Promise<McpToolResult> {
  const reads = KAIROGEN_READ_TOOLS.includes(tool);
  if (!reads) return callKairogenOnce(deps, tool, args, options, false);
  try {
    return await callKairogenOnce(deps, tool, args, options, true);
  } catch (error) {
    if (!(error instanceof McpError) || error.code !== 'tool_error') throw error;
    if (!TRANSIENT_TOOL_ERROR.test(error.message)) throw error;
    await new Promise((resolve) =>
      setTimeout(resolve, deps.transientRetryMs ?? KAIROGEN_TRANSIENT_RETRY_MS),
    );
    try {
      return await callKairogenOnce(deps, tool, args, options, true);
    } catch (again) {
      if (
        again instanceof McpError &&
        again.code === 'tool_error' &&
        TRANSIENT_TOOL_ERROR.test(again.message)
      ) {
        throw new McpError(
          'unavailable',
          'o Kairogen respondeu com erro do próprio servidor duas vezes',
        );
      }
      throw again;
    }
  }
}

async function callKairogenOnce(
  deps: KairogenDeps,
  tool: KairogenToolName,
  args: Record<string, unknown>,
  options: { timeoutMs?: number },
  reads: boolean,
): Promise<McpToolResult> {
  const force = { next: false };
  const client = mcp(deps, force);
  try {
    return await client.callTool(tool, args, { retry: reads, timeoutMs: options.timeoutMs });
  } catch (error) {
    if (!(error instanceof McpError) || error.code !== 'unauthorized' || !reads) throw error;
    force.next = true;
    return mcp(deps, force).callTool(tool, args, { retry: true, timeoutMs: options.timeoutMs });
  }
}

/** Protocol version and the tools on offer, stored for the settings screen and the docs. */
export async function describeServer(deps: KairogenDeps): Promise<KairogenTool[]> {
  const client = mcp(deps, { next: false });
  const { protocolVersion } = await client.initialize();
  const known: readonly string[] = KAIROGEN_TOOLS;
  const tools = (await client.listTools()).filter((tool) => known.includes(tool.name));
  await upsert(deps.db, { protocolVersion, tools }, nowOf(deps));
  return tools;
}

/**
 * The balance. `get_credits` answers `{ credits_remaining, stats: { creditsUsed, … } }`
 * (read from the staging log, 2026-09-21): that one field is the balance, and no
 * other number in the answer is ever taken for it.
 */
export function creditsFrom(result: McpToolResult, now: Date): KairogenCredits {
  const data = result.data;
  const value =
    data !== null && typeof data === 'object' && !Array.isArray(data)
      ? (data as Record<string, unknown>).credits_remaining
      : undefined;
  const balance = typeof value === 'number' && Number.isFinite(value) ? value : null;
  return {
    balance,
    // A code, not the provider's words: its text is data and never goes to the screen.
    detail: balance === null ? 'sem_saldo_na_resposta' : null,
    checkedAt: now.toISOString(),
  };
}

const DETAIL: Record<string, string> = {
  expired: 'O código expirou antes da autorização. Conecte de novo.',
  denied: 'A autorização foi negada no Kairogen.',
  token_refused: 'O Kairogen recusou a autorização. Conecte de novo.',
  refresh_refused: 'O Kairogen não renovou o acesso. Conecte de novo.',
  no_refresh_token: 'O acesso expirou e não pode ser renovado. Conecte de novo.',
};

export async function getStatus(
  deps: KairogenDeps,
  options: { withCredits?: boolean } = {},
): Promise<KairogenStatus> {
  const [stored] = await deps.db
    .select({ connection: integrationConnections, connectedByName: employees.fullName })
    .from(integrationConnections)
    .leftJoin(employees, eq(employees.id, integrationConnections.connectedBy))
    .where(
      and(
        eq(integrationConnections.tenantId, TENANT),
        eq(integrationConnections.provider, PROVIDER),
      ),
    );
  const connection = stored?.connection;
  const now = nowOf(deps);

  const raw = connection?.pending as StoredPending | null | undefined;
  const pending: KairogenPendingAuthorization | null =
    connection?.state === 'pending' && raw
      ? {
          flow: raw.flow,
          userCode: raw.userCode,
          verificationUri: raw.verificationUri,
          verificationUriComplete: raw.verificationUriComplete,
          authorizationUrl: raw.authorizationUrl,
          expiresAt: raw.expiresAt,
          intervalSeconds: raw.intervalSeconds,
        }
      : null;

  let credits: KairogenCredits | null = null;
  let detail = connection?.lastError ? (DETAIL[connection.lastError] ?? null) : null;
  let state = connection?.state ?? 'disconnected';
  if (options.withCredits && state === 'connected') {
    try {
      credits = creditsFrom(await callKairogen(deps, 'get_credits'), now);
    } catch (error) {
      const again = await row(deps.db);
      state = again?.state ?? state;
      detail =
        state === 'needs_reconnect'
          ? (DETAIL[again?.lastError ?? ''] ?? 'Conecte de novo.')
          : error instanceof McpError
            ? 'Não foi possível ler o saldo agora.'
            : detail;
      if (!(error instanceof McpError)) throw error;
    }
  }

  return {
    state,
    detail,
    connectedAt: connection?.connectedAt?.toISOString() ?? null,
    connectedByName: state === 'connected' ? (stored?.connectedByName ?? null) : null,
    scopes: connection?.scopes ?? [],
    pending,
    credits,
    plan: KAIROGEN_PLANS.includes(connection?.plan as KairogenPlan)
      ? (connection?.plan as KairogenPlan)
      : DEFAULT_KAIROGEN_PLAN,
    protocolVersion: connection?.protocolVersion ?? null,
    tools: (connection?.tools as KairogenTool[] | undefined) ?? [],
  };
}
