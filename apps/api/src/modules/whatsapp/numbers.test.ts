import { createHmac, randomBytes } from 'node:crypto';
import { SESSION_COOKIE, type RoleKey, type WaNumbersView } from '@wings/shared';
import { eq, inArray, isNotNull } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { buildApp } from '../../app.js';
import type { Database } from '../../db/client.js';
import {
  auditLog,
  crmNotifications,
  waContacts,
  waConversations,
  waMessages,
  waNumbers,
  waTemplates,
} from '../../db/schema/index.js';
import { loadEnv, type Env } from '../../env.js';
import { createSecretBox } from '../../lib/secret-box.js';
import { createTestDatabase, type TestDatabase } from '../../test/db.js';
import { createEmployee, TEST_CPF_KEY, TEST_INDEX_KEY } from '../../test/factories.js';
import { applyWhatsAppPayload, processWhatsAppEvents } from './intake.js';
import { warnExpiringTokens } from './alerts.js';
import { numberConfigOf, numbersDepsOf, renewExpiringTokens, workNumberOf } from './numbers.js';

/**
 * Connecting a seller's WhatsApp Business number by coexistence, against a simulated Meta: the
 * code exchange, the WABA's numbers read with the business token, the subscription and the two
 * one-time syncs in order, the token sealed and never answered, and the webhook marking a number
 * that left. No test reaches the network.
 */

const KEY = randomBytes(32).toString('base64');
const APP_ID = '1579023596665415';
const APP_SECRET = 'whatsapp-app-secret-for-tests';
const VERIFY = 'whatsapp-verify-token-long-enough';
const BUSINESS_TOKEN = 'EAAG-business-token-from-signup';
const WABA = '3100000000000001';
const NUMBER = '4200000000000001';
const PORTFOLIO = '5300000000000001';
/** Made-up numbers: the official one of this test environment, and its WABA. */
const OFFICIAL_ID = '1253469287856067';
const OFFICIAL_WABA = '3100000000000099';
const OFFICIAL_PHONE = '5521977770000';
const START = new Date('2026-10-20T15:00:00Z');

let harness: TestDatabase;
let db: Database;
let app: FastifyInstance;
let clock = START;

type Answer = () => Response | Promise<Response>;
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
const cut: Answer = () => {
  throw new TypeError('fetch failed');
};

/** What the fake Graph answers next, by step, and every call it got. */
let answers: Record<string, Answer>;
const calls: { step: string; auth: string | null; url: URL; body: unknown }[] = [];
const defaults = (): Record<string, Answer> => ({
  exchange: () => json({ access_token: BUSINESS_TOKEN, token_type: 'bearer' }),
  numbers: () =>
    json({
      data: [
        {
          id: NUMBER,
          display_phone_number: '+55 21 99999-0000',
          verified_name: 'Vendedor Teste',
          is_on_biz_app: true,
          platform_type: 'CLOUD_API',
        },
      ],
    }),
  owner: () => json({ owner_business_info: { id: PORTFOLIO, name: 'Wings' }, id: WABA }),
  subscribe: () => json({ success: true }),
  sync: () => json({ request_id: `req-${calls.filter((c) => c.step === 'sync').length}` }),
});

const metaFetch = (async (input: string | URL | Request, init?: RequestInit) => {
  const url = new URL(
    typeof input === 'string' ? input : input instanceof URL ? input.href : input.url,
  );
  const auth = new Headers(init?.headers).get('authorization');
  const body = init?.body ? (JSON.parse(String(init.body)) as unknown) : null;
  const step = url.pathname.endsWith('/oauth/access_token')
    ? url.searchParams.get('grant_type') === 'fb_exchange_token'
      ? 'refresh'
      : 'exchange'
    : url.pathname.endsWith(`/${WABA}/phone_numbers`)
      ? 'numbers'
      : url.pathname.endsWith(`/${WABA}/subscribed_apps`)
        ? 'subscribe'
        : url.pathname.endsWith(`/${NUMBER}/smb_app_data`)
          ? 'sync'
          : url.pathname.endsWith(`/${WABA}`)
            ? 'owner'
            : 'unknown';
  calls.push({ step, auth, url, body });
  const answer = answers[step];
  return answer ? answer() : json({ error: { code: 100, message: 'unknown path' } }, 400);
}) as typeof fetch;

const baseEnv = (extra: Record<string, string> = {}): Env =>
  loadEnv({
    NODE_ENV: 'test',
    DATABASE_URL: harness.url,
    SESSION_SECRET: 'x'.repeat(48),
    CPF_ENCRYPTION_KEY: TEST_CPF_KEY,
    CPF_INDEX_KEY: TEST_INDEX_KEY,
    APP_BASE_URL: 'http://localhost:5173',
    WHATSAPP_APP_SECRET: APP_SECRET,
    WHATSAPP_WEBHOOK_VERIFY_TOKEN: VERIFY,
    WHATSAPP_APP_ID: APP_ID,
    // The env number is the official one; the work numbers are other ids.
    WHATSAPP_PHONE_NUMBER_ID: OFFICIAL_ID,
    WHATSAPP_WABA_ID: OFFICIAL_WABA,
    WINGS_WHATSAPP_NUMBER: OFFICIAL_PHONE,
    ...extra,
  });

beforeAll(async () => {
  harness = await createTestDatabase();
  db = harness.db;
  app = await buildApp({
    env: baseEnv({ INTEGRATIONS_ENCRYPTION_KEY: KEY, WHATSAPP_ES_CONFIG_ID: '987654321' }),
    db,
    now: () => clock,
    whatsappFetch: metaFetch,
  });
}, 60_000);

afterAll(async () => {
  await app?.close();
  await harness?.drop();
});

beforeEach(async () => {
  answers = defaults();
  calls.length = 0;
  clock = START;
  // A work number's chats go first: they point at the number.
  const chats = db
    .select({ id: waConversations.id })
    .from(waConversations)
    .where(isNotNull(waConversations.numberId));
  await db.delete(waMessages).where(inArray(waMessages.conversationId, chats));
  await db.delete(waConversations).where(isNotNull(waConversations.numberId));
  await db.delete(waNumbers);
});

async function sessionFor(role: RoleKey) {
  const employee = await createEmployee(db, {
    role,
    sector: role === 'diretoria' || role === 'admin_master' ? 'diretoria' : 'comercial',
  });
  const login = await app.inject({
    method: 'POST',
    url: '/auth/login',
    payload: { email: employee.email, password: employee.password },
  });
  const token = login.cookies.find((c) => c.name === SESSION_COOKIE)?.value;
  if (!token) throw new Error('login failed');
  return { id: employee.id, cookies: { [SESSION_COOKIE]: token } };
}

const connect = (
  cookies: Record<string, string>,
  payload: Record<string, unknown>,
  target: FastifyInstance = app,
) => target.inject({ method: 'POST', url: '/whatsapp/numbers/connect', cookies, payload });

describe('the work numbers', () => {
  let admin: Awaited<ReturnType<typeof sessionFor>>;
  let seller: Awaited<ReturnType<typeof sessionFor>>;
  let numberId = '';
  beforeAll(async () => {
    admin = await sessionFor('admin_master');
    seller = await sessionFor('vendedor_expansao');
  });
  const register = (extra: Record<string, unknown> = {}, cookies = admin.cookies) =>
    app.inject({
      method: 'POST',
      url: '/whatsapp/numbers',
      cookies,
      payload: {
        phone: '(21) 99999-0000',
        label: 'Comercial teste',
        ownerEmployeeId: seller.id,
        sector: 'comercial',
        eligibility: 'confirmado',
        ...extra,
      },
    });
  beforeEach(async () => {
    numberId = (await register()).json<{ number: { id: string } }>().number.id;
  });
  const payload = (extra: Record<string, unknown> = {}) => ({
    code: 'code-from-embedded-signup',
    wabaId: WABA,
    numberId,
    ...extra,
  });

  it('shows the signup config to an Admin Master and refuses everyone else', async () => {
    const view = await app.inject({
      method: 'GET',
      url: '/whatsapp/numbers',
      cookies: admin.cookies,
    });
    expect(view.statusCode).toBe(200);
    expect(view.json<WaNumbersView>()).toMatchObject({
      signup: { appId: APP_ID, configId: '987654321', graphVersion: 'v23.0' },
      missing: [],
      numbers: [{ status: 'registered', phone: '5521999990000', phoneNumberId: null }],
    });
    expect(view.json<WaNumbersView>().people.map((p) => p.id)).toContain(seller.id);
    for (const role of ['vendedor_expansao', 'gerente_comercial', 'diretoria'] as const) {
      const other = await sessionFor(role);
      const read = await app.inject({
        method: 'GET',
        url: '/whatsapp/numbers',
        cookies: other.cookies,
      });
      expect(read.statusCode).toBe(403);
      expect((await connect(other.cookies, payload())).statusCode).toBe(403);
      expect((await register({ phone: '21988880000' }, other.cookies)).statusCode).toBe(403);
    }
    expect(calls).toHaveLength(0);
  });

  it('connects: code → token, the number read with it, subscription, contacts then history', async () => {
    const res = await connect(admin.cookies, payload());
    expect(res.statusCode).toBe(200);
    expect(calls.map((c) => c.step)).toEqual([
      'exchange',
      'numbers',
      'owner',
      'subscribe',
      'sync',
      'sync',
    ]);
    const exchange = calls[0]!;
    expect(exchange.auth).toBeNull();
    expect(exchange.url.searchParams.get('client_id')).toBe(APP_ID);
    expect(exchange.url.searchParams.get('client_secret')).toBe(APP_SECRET);
    expect(exchange.url.searchParams.get('code')).toBe('code-from-embedded-signup');
    for (const call of calls.slice(1)) {
      expect(call.auth).toBe(`Bearer ${BUSINESS_TOKEN}`);
      expect(call.url.searchParams.has('access_token')).toBe(false);
    }
    expect(calls[4]!.body).toEqual({
      messaging_product: 'whatsapp',
      sync_type: 'smb_app_state_sync',
    });
    expect(calls[5]!.body).toEqual({ messaging_product: 'whatsapp', sync_type: 'history' });

    expect(res.body).not.toContain(BUSINESS_TOKEN);
    const answer = res.json<{ number: WaNumbersView['numbers'][number]; steps: unknown }>();
    expect(answer.steps).toEqual({ webhooks: 'ok', contacts: 'requested', history: 'requested' });
    expect(answer.number).toMatchObject({
      phoneNumberId: NUMBER,
      wabaId: WABA,
      businessId: PORTFOLIO,
      displayPhone: '+55 21 99999-0000',
      ownerEmployeeId: seller.id,
      status: 'connected',
      webhooksSubscribed: true,
      contactsSync: 'requested',
      historySync: 'requested',
      historyProgress: null,
      syncDeadline: '2026-10-21T15:00:00.000Z',
      // Meta gave no end for this token.
      tokenExpiresAt: null,
    });

    const [row] = await db.select().from(waNumbers);
    expect(row!.tokenEnc).not.toContain(BUSINESS_TOKEN);
    expect(createSecretBox(KEY).open(row!.tokenEnc!)).toBe(BUSINESS_TOKEN);
    expect(row!.contactsSyncRequest).toBe('req-1');
    expect(row!.historySyncRequest).toBe('req-2');

    const audit = await db.query.auditLog.findFirst({
      where: eq(auditLog.action, 'whatsapp.number_connected'),
    });
    expect(audit?.entityId).toBe(row!.id);
    expect(JSON.stringify(audit?.metadata)).not.toContain(BUSINESS_TOKEN);
    expect(JSON.stringify(audit?.metadata)).not.toContain('99999');

    const listed = await app.inject({
      method: 'GET',
      url: '/whatsapp/numbers',
      cookies: admin.cookies,
    });
    expect(listed.body).not.toContain(BUSINESS_TOKEN);
    expect(listed.json<WaNumbersView>().numbers).toHaveLength(1);
  });

  it('saves nothing when Meta refuses the code, or the number is not the WABA’s', async () => {
    answers.exchange = () => json({ error: { code: 100, message: 'expired code' } }, 400);
    const refused = await connect(admin.cookies, payload());
    expect(refused.statusCode).toBe(502);
    expect(refused.json()).toMatchObject({ error: 'code_refused', metaCode: 100 });

    answers = defaults();
    const other = await connect(admin.cookies, payload({ phoneNumberId: '4299999999999999' }));
    expect(other.statusCode).toBe(409);
    expect(other.json()).toMatchObject({ error: 'number_not_found' });

    answers.numbers = () =>
      json({ data: [{ id: NUMBER, is_on_biz_app: false, platform_type: 'CLOUD_API' }] });
    const notApp = await connect(admin.cookies, payload());
    expect(notApp.json()).toMatchObject({ error: 'not_business_app' });

    answers.numbers = () => json({ data: [{ id: NUMBER }, { id: '4200000000000002' }] });
    const two = await connect(admin.cookies, payload());
    expect(two.json()).toMatchObject({ error: 'number_ambiguous' });

    const [row] = await db.select().from(waNumbers);
    expect(row).toMatchObject({ status: 'registered', phoneNumberId: null, tokenEnc: null });
    expect(calls.some((c) => c.step === 'subscribe' || c.step === 'sync')).toBe(false);
  });

  it('refuses an owner who is not active, at the registry and before calling Meta', async () => {
    const gone = await createEmployee(db, { role: 'vendedor_expansao', status: 'inactive' });
    const refused = await register({ phone: '21988880000', ownerEmployeeId: gone.id });
    expect(refused.statusCode).toBe(400);
    expect(refused.json()).toMatchObject({ error: 'owner_invalid' });
    // Any active person may own one (Diretoria, the Admin), not only a seller.
    expect((await register({ phone: '21988880001', ownerEmployeeId: admin.id })).statusCode).toBe(
      201,
    );
    await db.update(waNumbers).set({ ownerEmployeeId: gone.id }).where(eq(waNumbers.id, numberId));
    const res = await connect(admin.cookies, payload());
    expect(res.statusCode).toBe(400);
    expect(res.json()).toMatchObject({ error: 'owner_invalid' });
    expect(calls).toHaveLength(0);
  });

  it('never takes the official number as a work number', async () => {
    const typed = await register({ phone: '(21) 97777-0000' });
    expect(typed.statusCode).toBe(409);
    expect(typed.json()).toMatchObject({ error: 'official_number' });
    const edited = await app.inject({
      method: 'PATCH',
      url: `/whatsapp/numbers/${numberId}`,
      cookies: admin.cookies,
      payload: { phone: '21977770000' },
    });
    expect(edited.json()).toMatchObject({ error: 'official_number' });
    // The official WABA is refused before the code is spent.
    const byWaba = await connect(admin.cookies, payload({ wabaId: OFFICIAL_WABA }));
    expect(byWaba.json()).toMatchObject({ error: 'official_number' });
    expect(calls).toHaveLength(0);
    // Meta shows the official number's id, or its phone, inside another WABA.
    answers.numbers = () =>
      json({ data: [{ id: OFFICIAL_ID, display_phone_number: '+55 21 99999-0000' }] });
    expect((await connect(admin.cookies, payload())).json()).toMatchObject({
      error: 'official_number',
    });
    answers.numbers = () =>
      json({ data: [{ id: NUMBER, display_phone_number: '+55 21 97777-0000' }] });
    expect((await connect(admin.cookies, payload())).json()).toMatchObject({
      error: 'official_number',
    });
    const [row] = await db.select().from(waNumbers);
    expect(row).toMatchObject({ status: 'registered', tokenEnc: null });
    // And a change that names it is never read as a work number's, whatever a row says.
    await db
      .update(waNumbers)
      .set({ phoneNumberId: OFFICIAL_ID, wabaId: WABA })
      .where(eq(waNumbers.id, numberId));
    expect(
      await workNumberOf(db, { phoneNumberId: OFFICIAL_ID, wabaId: WABA } as never, {
        phoneNumberId: OFFICIAL_ID,
        wabaId: OFFICIAL_WABA,
      }),
    ).toBeNull();
  });

  it('each refusal from Meta says what happened and what to do, by Meta’s code', async () => {
    const refusal = async (step: 'exchange' | 'numbers', answer: Answer) => {
      answers = defaults();
      answers[step] = answer;
      const res = await connect(admin.cookies, payload());
      expect(res.statusCode).toBe(502);
      return res.json<{ error: string; message: string; metaCode?: number }>();
    };
    const metaError = (code: number) => () => json({ error: { code, message: 'x' } }, 400);
    expect((await refusal('exchange', metaError(100))).message).toContain(
      'venceu (ela vale 30 segundos) ou já foi usada',
    );
    expect((await refusal('exchange', cut)).message).toContain('A Meta não respondeu');
    expect((await refusal('numbers', metaError(100))).message).toContain(
      'não reconheceu a conta do WhatsApp',
    );
    expect((await refusal('numbers', metaError(200))).message).toContain(
      'aceite todas as permissões',
    );
    expect((await refusal('numbers', metaError(10))).message).toContain(
      'aceite todas as permissões',
    );
    expect((await refusal('numbers', metaError(190))).message).toContain(
      'O acesso dado pela Meta venceu',
    );
    expect((await refusal('numbers', metaError(2))).message).toContain('instabilidade');
    expect((await refusal('numbers', metaError(80008))).message).toContain('Muitas tentativas');
    expect((await refusal('numbers', metaError(368))).message).toContain('avise o Eric');
    const unknown = await refusal('exchange', metaError(12345));
    expect(unknown).toMatchObject({ error: 'code_refused', metaCode: 12345 });
    expect(unknown.message).toContain('passe ao suporte o código META-12345');
    const [row] = await db.select().from(waNumbers).where(eq(waNumbers.id, numberId));
    expect(row).toMatchObject({ status: 'registered', tokenEnc: null });
  });

  it('a number already connected on another row of the list is refused as such', async () => {
    const other = (await register({ phone: '(21) 98888-1111', label: 'Outro teste' })).json<{
      number: { id: string };
    }>().number.id;
    await db
      .update(waNumbers)
      .set({ phoneNumberId: NUMBER, wabaId: WABA })
      .where(eq(waNumbers.id, other));
    const res = await connect(admin.cookies, payload());
    expect(res.statusCode).toBe(409);
    expect(res.json()).toMatchObject({
      error: 'number_in_use',
      message: expect.stringContaining('já está conectado em outro cadastro') as unknown,
    });
    expect(calls.some((c) => c.step === 'subscribe')).toBe(false);
  });

  it('connects only a number the registry confirmed, before spending the code', async () => {
    await db
      .update(waNumbers)
      .set({ eligibility: 'a_confirmar' })
      .where(eq(waNumbers.id, numberId));
    const res = await connect(admin.cookies, payload());
    expect(res.statusCode).toBe(409);
    expect(res.json()).toMatchObject({ error: 'not_eligible' });
    expect(calls).toHaveLength(0);
  });

  it('takes only the registered number from Meta’s window', async () => {
    answers.numbers = () =>
      json({ data: [{ id: NUMBER, display_phone_number: '+55 21 98888-1111' }] });
    const other = await connect(admin.cookies, payload());
    expect(other.statusCode).toBe(409);
    expect(other.json()).toMatchObject({ error: 'number_mismatch' });
    expect(calls.some((c) => c.step === 'subscribe')).toBe(false);
  });

  it('keeps the token’s end and the registry’s fields; the number is locked once connected', async () => {
    answers.exchange = () => json({ access_token: BUSINESS_TOKEN, expires_in: 5_184_000 });
    const res = await connect(admin.cookies, payload());
    expect(res.json<{ number: { tokenExpiresAt: string } }>().number.tokenExpiresAt).toBe(
      '2026-12-19T15:00:00.000Z',
    );
    const patched = await app.inject({
      method: 'PATCH',
      url: `/whatsapp/numbers/${numberId}`,
      cookies: admin.cookies,
      payload: {
        eligibility: 'confirmado',
        eligibilityNotes: 'App 2.24.20 no celular.',
        checks: ['app', 'work'],
      },
    });
    expect(patched.statusCode).toBe(200);
    expect(patched.json()).toMatchObject({
      number: {
        eligibility: 'confirmado',
        checks: ['app', 'work'],
        label: 'Comercial teste',
        sector: 'comercial',
        status: 'connected',
      },
    });
    const locked = await app.inject({
      method: 'PATCH',
      url: `/whatsapp/numbers/${numberId}`,
      cookies: admin.cookies,
      payload: { phone: '21988887777' },
    });
    expect(locked.json()).toMatchObject({ error: 'phone_locked' });
    const twice = await register();
    expect(twice.json()).toMatchObject({ error: 'phone_taken' });
    const audit = await db.query.auditLog.findFirst({
      where: eq(auditLog.action, 'whatsapp.number_updated'),
    });
    expect(audit?.metadata).toEqual({ fields: ['checks', 'eligibility', 'eligibilityNotes'] });
    expect(JSON.stringify(audit?.metadata)).not.toContain('2.24');
  });

  it('refuses to hand a connected number to another owner, and takes it again when it is not', async () => {
    await connect(admin.cookies, payload());
    const other = await sessionFor('admin_master');
    const otherOwner = await app.inject({
      method: 'PATCH',
      url: `/whatsapp/numbers/${numberId}`,
      cookies: admin.cookies,
      payload: { ownerEmployeeId: other.id },
    });
    expect(otherOwner.statusCode).toBe(409);
    expect(otherOwner.json()).toMatchObject({ error: 'owner_locked' });
    const row = await db.query.waNumbers.findFirst({ where: eq(waNumbers.id, numberId) });
    expect(row?.ownerEmployeeId).toBe(seller.id);

    // The other registry fields still change, and an owner not connected can still be handed over.
    const label = await app.inject({
      method: 'PATCH',
      url: `/whatsapp/numbers/${numberId}`,
      cookies: admin.cookies,
      payload: { label: 'Comercial 2' },
    });
    expect(label.statusCode).toBe(200);
    const registered = await register({ phone: '(21) 99999-0009' });
    const registeredId = registered.json<{ number: { id: string } }>().number.id;
    const free = await app.inject({
      method: 'PATCH',
      url: `/whatsapp/numbers/${registeredId}`,
      cookies: admin.cookies,
      payload: { ownerEmployeeId: other.id },
    });
    expect(free.statusCode).toBe(200);
  });

  it('does not ask for the syncs before the subscription went through; "Tentar de novo" does', async () => {
    answers.subscribe = () => json({ error: { code: 200, message: 'no permission' } }, 403);
    const first = await connect(admin.cookies, payload());
    expect(first.statusCode).toBe(200);
    expect(first.json()).toMatchObject({
      steps: { webhooks: 'failed', contacts: 'skipped', history: 'skipped' },
      number: { webhooksSubscribed: false, contactsSync: null, historySync: null },
    });
    expect(calls.some((c) => c.step === 'sync')).toBe(false);

    answers.subscribe = defaults().subscribe!;
    calls.length = 0;
    const id = first.json<{ number: { id: string } }>().number.id;
    const retry = await app.inject({
      method: 'POST',
      url: `/whatsapp/numbers/${id}/retry`,
      cookies: admin.cookies,
    });
    expect(retry.statusCode).toBe(200);
    expect(calls.map((c) => c.step)).toEqual(['subscribe', 'sync', 'sync']);
    expect(retry.json()).toMatchObject({
      steps: { webhooks: 'ok', contacts: 'requested', history: 'requested' },
    });
  });

  it('never sends again a sync Meta did not answer, and stops at the 24 hours', async () => {
    answers.sync = cut;
    const first = await connect(admin.cookies, payload());
    expect(first.json()).toMatchObject({
      steps: { contacts: 'unknown', history: 'skipped' },
      number: { contactsSync: 'unknown', historySync: null },
    });
    const id = first.json<{ number: { id: string } }>().number.id;

    // Meta refuses the history this time: it stays owed.
    answers.sync = () => json({ error: { code: 100, message: 'refused' } }, 400);
    calls.length = 0;
    const retry = await app.inject({
      method: 'POST',
      url: `/whatsapp/numbers/${id}/retry`,
      cookies: admin.cookies,
    });
    expect(
      calls.map((c) => [c.step, (c.body as { sync_type?: string } | null)?.sync_type]),
    ).toEqual([['sync', 'history']]);
    expect(retry.json()).toMatchObject({ steps: { contacts: 'unknown', history: 'failed' } });

    clock = new Date(START.getTime() + 24 * 3_600_000 + 1);
    // A new login: the first one expired with the clock.
    const later = await sessionFor('admin_master');
    const late = await app.inject({
      method: 'POST',
      url: `/whatsapp/numbers/${id}/retry`,
      cookies: later.cookies,
    });
    expect(late.statusCode).toBe(409);
    expect(late.json()).toMatchObject({ error: 'sync_expired' });
  });

  it('connecting the same number again replaces its token and starts its 24 hours anew', async () => {
    await connect(admin.cookies, payload());
    clock = new Date(START.getTime() + 3 * 86_400_000);
    const later = await sessionFor('admin_master');
    answers.exchange = () => json({ access_token: 'EAAG-second-token' });
    const again = await connect(later.cookies, payload({ phoneNumberId: NUMBER }));
    expect(again.statusCode).toBe(200);
    const rows = await db.select().from(waNumbers);
    expect(rows).toHaveLength(1);
    expect(createSecretBox(KEY).open(rows[0]!.tokenEnc!)).toBe('EAAG-second-token');
    expect(rows[0]!.connectedAt!.toISOString()).toBe(clock.toISOString());
    expect(rows[0]!.contactsSyncRequest).toBe('req-3');
    expect(rows[0]!.phone).toBe('5521999990000');
  });

  it('the webhook marks a number that left, and how far its history is', async () => {
    await connect(admin.cookies, payload());
    const deliver = (body: unknown) => {
      const raw = JSON.stringify(body);
      return app.inject({
        method: 'POST',
        url: '/integrations/whatsapp/webhook',
        headers: {
          'content-type': 'application/json',
          'x-hub-signature-256': `sha256=${createHmac('sha256', APP_SECRET).update(raw).digest('hex')}`,
        },
        payload: raw,
      });
    };
    const entry = (field: string, value: unknown) => ({
      object: 'whatsapp_business_account',
      entry: [{ id: WABA, changes: [{ field, value }] }],
    });
    const history = (progress: number) =>
      entry('history', {
        messaging_product: 'whatsapp',
        metadata: { display_phone_number: '5521999990000', phone_number_id: NUMBER },
        history: [{ metadata: { phase: 0, chunk_order: 1, progress }, threads: [] }],
      });
    expect((await deliver(history(40))).statusCode).toBe(200);
    expect((await deliver(history(25))).statusCode).toBe(200);
    await deliver(
      entry('account_update', {
        event: 'PARTNER_REMOVED',
        disconnection_info: { reason: 'PRIMARY_INACTIVITY', initiated_by: 'SYSTEM' },
      }),
    );
    // Another WABA's account_update is not ours.
    await deliver({
      object: 'whatsapp_business_account',
      entry: [
        {
          id: '3199999999999999',
          changes: [{ field: 'account_update', value: { event: 'ACCOUNT_OFFBOARDED' } }],
        },
      ],
    });
    await processWhatsAppEvents({
      db,
      phoneNumberId: OFFICIAL_ID,
      log: () => {},
      now: () => clock,
    });

    const [row] = await db.select().from(waNumbers);
    expect(row).toMatchObject({
      historyProgress: 40,
      status: 'disconnected',
      disconnectReason: 'PARTNER_REMOVED: PRIMARY_INACTIVITY',
    });
    const retry = await app.inject({
      method: 'POST',
      url: `/whatsapp/numbers/${row!.id}/retry`,
      cookies: admin.cookies,
    });
    expect(retry.statusCode).toBe(404);
  });

  it('brings the number’s messages in as its own chat, never Sofia’s; its templates stay out', async () => {
    await connect(admin.cookies, payload());
    await db
      .insert(waTemplates)
      .values({ name: 'boas_vindas', language: 'pt_BR', status: 'APPROVED', category: 'MARKETING' })
      .onConflictDoNothing();
    const bodies = [
      {
        object: 'whatsapp_business_account',
        entry: [
          {
            id: WABA,
            changes: [
              {
                field: 'messages',
                value: {
                  messaging_product: 'whatsapp',
                  metadata: { display_phone_number: '5521999990000', phone_number_id: NUMBER },
                  contacts: [{ wa_id: '5521988887777', profile: { name: 'Cliente' } }],
                  messages: [
                    {
                      id: 'wamid.SELLER1',
                      from: '5521988887777',
                      timestamp: '1792508400',
                      type: 'text',
                      text: { body: 'oi' },
                    },
                  ],
                },
              },
            ],
          },
        ],
      },
      {
        object: 'whatsapp_business_account',
        entry: [
          {
            id: WABA,
            changes: [
              {
                field: 'message_template_status_update',
                value: {
                  event: 'REJECTED',
                  message_template_name: 'boas_vindas',
                  message_template_language: 'pt_BR',
                },
              },
            ],
          },
        ],
      },
    ];
    for (const body of bodies)
      await applyWhatsAppPayload(
        { db, phoneNumberId: null, log: () => {}, now: () => clock },
        body,
      );
    const [message] = await db
      .select()
      .from(waMessages)
      .where(eq(waMessages.wamid, `${numberId}:wamid.SELLER1`));
    expect(message).toMatchObject({ direction: 'in', author: 'contact', text: 'oi' });
    const [chat] = await db
      .select()
      .from(waConversations)
      .where(eq(waConversations.id, message!.conversationId));
    expect(chat).toMatchObject({ numberId, attendance: 'with_person', sofiaDueAt: null });
    // The official number's 24-hour window is not opened by a message to a work number.
    const [contact] = await db
      .select()
      .from(waContacts)
      .where(eq(waContacts.phone, '5521988887777'));
    expect(contact?.lastInboundAt).toBeNull();
    const [template] = await db
      .select()
      .from(waTemplates)
      .where(eq(waTemplates.name, 'boas_vindas'));
    expect(template?.status).toBe('APPROVED');
  });

  it('runs one connection at a time per number', async () => {
    answers.subscribe = () => json({ error: { code: 200, message: 'no permission' } }, 403);
    const first = await connect(admin.cookies, payload());
    const id = first.json<{ number: { id: string } }>().number.id;
    let release: () => void = () => {};
    answers.subscribe = () =>
      new Promise<Response>((resolve) => (release = () => resolve(json({ success: true }))));
    const retry = () =>
      app.inject({ method: 'POST', url: `/whatsapp/numbers/${id}/retry`, cookies: admin.cookies });
    const slow = retry();
    await vi.waitFor(() => expect(calls.filter((c) => c.step === 'subscribe')).toHaveLength(2));
    const busy = await retry();
    expect(busy.statusCode).toBe(409);
    expect(busy.json()).toMatchObject({ error: 'busy' });
    release();
    expect((await slow).json()).toMatchObject({
      steps: { webhooks: 'ok', contacts: 'requested', history: 'requested' },
    });
    expect(calls.filter((c) => c.step === 'sync')).toHaveLength(2);
  });

  it("a run that outlived its reservation does not free another container's", async () => {
    answers.subscribe = () => json({ error: { code: 200, message: 'no permission' } }, 403);
    const first = await connect(admin.cookies, payload());
    const id = first.json<{ number: { id: string } }>().number.id;
    let release: () => void = () => {};
    answers.subscribe = () =>
      new Promise<Response>((resolve) => (release = () => resolve(json({ success: true }))));
    const slow = app.inject({
      method: 'POST',
      url: `/whatsapp/numbers/${id}/retry`,
      cookies: admin.cookies,
    });
    await vi.waitFor(() => expect(calls.filter((c) => c.step === 'subscribe')).toHaveLength(2));
    // Meanwhile its two minutes ended and another container took the number.
    const theirs = new Date(clock.getTime() + 90_000);
    await db.update(waNumbers).set({ connectingUntil: theirs }).where(eq(waNumbers.id, id));
    release();
    await slow;
    const [row] = await db.select().from(waNumbers).where(eq(waNumbers.id, id));
    expect(row?.connectingUntil?.toISOString()).toBe(theirs.toISOString());
  });

  it('the reservation lives in the row: a live one refuses, one left by a dead container does not', async () => {
    answers.subscribe = () => json({ error: { code: 200, message: 'no permission' } }, 403);
    const first = await connect(admin.cookies, payload());
    const id = first.json<{ number: { id: string } }>().number.id;
    expect(
      (await db.query.waNumbers.findFirst({ where: eq(waNumbers.id, id) }))?.connectingUntil,
    ).toBeNull();
    answers.subscribe = defaults().subscribe!;
    const retry = () =>
      app.inject({ method: 'POST', url: `/whatsapp/numbers/${id}/retry`, cookies: admin.cookies });
    // Another container is connecting it right now.
    await db
      .update(waNumbers)
      .set({ connectingUntil: new Date(clock.getTime() + 60_000) })
      .where(eq(waNumbers.id, id));
    expect((await retry()).json()).toMatchObject({ error: 'busy' });
    // That container died a while ago: its reservation ended on its own.
    await db
      .update(waNumbers)
      .set({ connectingUntil: new Date(clock.getTime() - 1_000) })
      .where(eq(waNumbers.id, id));
    expect((await retry()).json()).toMatchObject({ steps: { webhooks: 'ok' } });
  });

  describe('the 60-day access', () => {
    const SIXTY_DAYS = 60 * 86_400;
    const renew = (id: string) =>
      app.inject({ method: 'POST', url: `/whatsapp/numbers/${id}/renew`, cookies: admin.cookies });
    const connected = async () => {
      answers.exchange = () =>
        json({ access_token: BUSINESS_TOKEN, token_type: 'bearer', expires_in: SIXTY_DAYS });
      const res = await connect(admin.cookies, payload());
      return res.json<{ number: { id: string; tokenExpiresAt: string } }>().number;
    };
    const tokenOf = async (id: string) =>
      (await numberConfigOf(db, createSecretBox(KEY), id))?.token ?? null;

    it('"Renovar acesso" asks Meta with the current token and seals the new one, never shown', async () => {
      const number = await connected();
      clock = new Date(START.getTime() + 55 * 86_400_000);
      answers.refresh = () =>
        json({ access_token: 'EAAG-renewed-token', token_type: 'bearer', expires_in: SIXTY_DAYS });
      const res = await renew(number.id);
      expect(res.statusCode).toBe(200);
      expect(res.json()).toMatchObject({ renewed: true, metaCode: null });
      expect(res.body).not.toContain('EAAG-');
      const asked = calls.find((c) => c.step === 'refresh')!;
      expect(asked.url.searchParams.get('fb_exchange_token')).toBe(BUSINESS_TOKEN);
      expect(asked.url.searchParams.get('set_token_expires_in_60_days')).toBe('true');
      expect(await tokenOf(number.id)).toBe('EAAG-renewed-token');
      expect(res.json().number.tokenExpiresAt).toBe(
        new Date(clock.getTime() + SIXTY_DAYS * 1000).toISOString(),
      );
      const audit = await db.query.auditLog.findFirst({
        where: eq(auditLog.action, 'whatsapp.number_token_renewed'),
      });
      expect(JSON.stringify(audit?.metadata)).not.toContain('EAAG-');
    });

    it('refused: the current token stays, the code is kept, and the daily pass warns once', async () => {
      const number = await connected();
      clock = new Date(START.getTime() + 55 * 86_400_000);
      answers.refresh = () => json({ error: { code: 190, message: 'Invalid OAuth token' } }, 400);
      expect((await renew(number.id)).json()).toMatchObject({ renewed: false, metaCode: 190 });
      expect(await tokenOf(number.id)).toBe(BUSINESS_TOKEN);
      expect(
        (await db.query.waNumbers.findFirst({ where: eq(waNumbers.id, number.id) }))
          ?.tokenRenewError,
      ).toBe('meta_190');

      // The daily pass: renewed at most once a day, and the Admin Master and the owner hear.
      const deps = numbersDepsOf({
        db,
        env: baseEnv({ INTEGRATIONS_ENCRYPTION_KEY: KEY, WHATSAPP_ES_CONFIG_ID: '987654321' }),
        whatsappFetch: metaFetch,
        now: () => clock,
      })!;
      calls.length = 0;
      await renewExpiringTokens(deps, () => {});
      expect(calls.filter((c) => c.step === 'refresh')).toHaveLength(0);
      clock = new Date(clock.getTime() + 86_400_000);
      await renewExpiringTokens(deps, () => {});
      expect(calls.filter((c) => c.step === 'refresh')).toHaveLength(1);
      await warnExpiringTokens(db, clock);
      await warnExpiringTokens(db, clock);
      const notices = await db
        .select()
        .from(crmNotifications)
        .where(eq(crmNotifications.kind, 'whatsapp_token_expiring'));
      // Once each, however many passes: the Admin Masters and the number's owner.
      for (const person of [admin.id, seller.id])
        expect(notices.filter((n) => n.recipientEmployeeId === person)).toHaveLength(1);
      expect(notices[0]!.message).toContain('vence em 4 dia(s)');
      expect(notices[0]!.message).not.toContain('99999');
    });
  });

  it('after the 24 hours still subscribes, but asks for no sync', async () => {
    answers.subscribe = () => json({ error: { code: 200, message: 'no permission' } }, 403);
    const first = await connect(admin.cookies, payload());
    const id = first.json<{ number: { id: string } }>().number.id;
    answers.subscribe = defaults().subscribe!;
    clock = new Date(START.getTime() + 2 * 86_400_000);
    const later = await sessionFor('admin_master');
    calls.length = 0;
    const retry = () =>
      app.inject({ method: 'POST', url: `/whatsapp/numbers/${id}/retry`, cookies: later.cookies });
    const subscribed = await retry();
    expect(subscribed.statusCode).toBe(200);
    expect(calls.map((c) => c.step)).toEqual(['subscribe']);
    expect(subscribed.json()).toMatchObject({
      steps: { webhooks: 'ok', contacts: 'skipped', history: 'skipped' },
      number: { webhooksSubscribed: true, contactsSync: null },
    });
    expect((await retry()).json()).toMatchObject({ error: 'sync_expired' });
  });

  it('answers 503 with the missing names while Embedded Signup is not configured', async () => {
    const bare = await buildApp({ env: baseEnv(), db, now: () => clock, whatsappFetch: metaFetch });
    try {
      const view = await bare.inject({
        method: 'GET',
        url: '/whatsapp/numbers',
        cookies: admin.cookies,
      });
      expect(view.json<WaNumbersView>()).toMatchObject({
        signup: null,
        missing: ['WHATSAPP_ES_CONFIG_ID', 'INTEGRATIONS_ENCRYPTION_KEY'],
      });
      const res = await connect(admin.cookies, payload(), bare);
      expect(res.statusCode).toBe(503);
      expect(res.json()).toMatchObject({ error: 'signup_not_configured' });
      expect(calls).toHaveLength(0);
    } finally {
      await bare.close();
    }
  });
});
