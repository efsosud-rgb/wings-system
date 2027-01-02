import {
  LEAD_PIPELINES,
  WINGS_CLIENT_ID,
  landingPageKeysOf,
  matchSourceRule,
  type LeadPipeline,
  type LeadSourceRuleKind,
} from '@wings/shared';
import { and, eq, isNull, or } from 'drizzle-orm';
import { clients, leadSourceRules, leadTrackingLinks } from '../../db/schema/index.js';
import { franchiseLpHosts } from './landing-base.js';
import type { Executor } from './lead-types.js';

// --- source rules -------------------------------------------------------------

export interface ClientResolution {
  clientId: string;
  mapped: boolean;
  ruleId: string | null;
  /** The funnel the rule sends the lead to, when it says. */
  pipeline: LeadPipeline | null;
  /** The brand the rule names, even when it is not yet a client. */
  brand: string | null;
}

const UNMAPPED: ClientResolution = {
  clientId: WINGS_CLIENT_ID,
  mapped: false,
  ruleId: null,
  pipeline: null,
  brand: null,
};

/**
 * The client, funnel and brand a conversion belongs to, by the rules people
 * keep in Formatação → Clientes and Integrações. A rule naming a brand that
 * is not a client yet files the lead under Wings Company, unmapped, and still
 * says the funnel and the brand.
 */
export async function resolveClient(
  db: Executor,
  kind: LeadSourceRuleKind,
  keys: readonly string[],
): Promise<ClientResolution> {
  if (keys.length === 0) return UNMAPPED;
  const rules = await db
    .select({
      id: leadSourceRules.id,
      kind: leadSourceRules.kind,
      pattern: leadSourceRules.pattern,
      clientId: leadSourceRules.clientId,
      pipeline: leadSourceRules.pipeline,
      brand: leadSourceRules.brand,
      clientName: clients.name,
    })
    .from(leadSourceRules)
    .leftJoin(clients, eq(clients.id, leadSourceRules.clientId))
    .where(
      and(
        eq(leadSourceRules.kind, kind),
        eq(leadSourceRules.active, true),
        or(isNull(leadSourceRules.clientId), eq(clients.active, true)),
      ),
    );
  const rule = matchSourceRule(
    rules.map((row) => ({ ...row, kind: row.kind as LeadSourceRuleKind })),
    kind,
    keys,
  );
  if (!rule) return UNMAPPED;
  const pipeline = (LEAD_PIPELINES as readonly string[]).includes(rule.pipeline ?? '')
    ? (rule.pipeline as LeadPipeline)
    : null;
  const brand =
    rule.brand ?? (rule.clientId && rule.clientId !== WINGS_CLIENT_ID ? rule.clientName : null);
  return rule.clientId
    ? { clientId: rule.clientId, mapped: true, ruleId: rule.id, pipeline, brand }
    : { ...UNMAPPED, ruleId: rule.id, pipeline, brand };
}

export function resolveLandingPage(
  db: Executor,
  input: { url?: string | null; identifier?: string | null },
): Promise<ClientResolution> {
  return resolveClient(db, 'landing_page', landingPageKeysOf(input, franchiseLpHosts()));
}

/** A form rule wins over a campaign rule: it is the more specific of the two. */
export async function resolveMetaSource(
  db: Executor,
  input: { formId?: string | null; campaignId?: string | null },
): Promise<ClientResolution> {
  if (input.formId) {
    const byForm = await resolveClient(db, 'meta_form', [input.formId]);
    if (byForm.ruleId) return byForm;
  }
  if (input.campaignId) {
    const byCampaign = await resolveClient(db, 'meta_campaign', [input.campaignId]);
    if (byCampaign.ruleId) return byCampaign;
  }
  return UNMAPPED;
}

/** Same as Meta's: the form's rule wins over the campaign's. */
export async function resolveTikTokSource(
  db: Executor,
  input: { formId?: string | null; campaignId?: string | null },
): Promise<ClientResolution> {
  if (input.formId) {
    const byForm = await resolveClient(db, 'tiktok_form', [input.formId]);
    if (byForm.ruleId) return byForm;
  }
  if (input.campaignId) {
    const byCampaign = await resolveClient(db, 'tiktok_campaign', [input.campaignId]);
    if (byCampaign.ruleId) return byCampaign;
  }
  return UNMAPPED;
}

/** Same as TikTok's: the form's rule wins over the campaign's. */
export async function resolveGoogleSource(
  db: Executor,
  input: { formId?: string | null; campaignId?: string | null },
): Promise<ClientResolution> {
  if (input.formId) {
    const byForm = await resolveClient(db, 'google_form', [input.formId]);
    if (byForm.ruleId) return byForm;
  }
  if (input.campaignId) {
    const byCampaign = await resolveClient(db, 'google_campaign', [input.campaignId]);
    if (byCampaign.ruleId) return byCampaign;
  }
  return UNMAPPED;
}

// --- tracking links -----------------------------------------------------------

/** The brand a link names in its text; Wings Company's own links carry just the code. */
export const brandOfLink = (client: { id: string; name: string }) =>
  client.id === WINGS_CLIENT_ID ? null : client.name;

export async function trackingLinkByCode(db: Executor, code: string) {
  return db.query.leadTrackingLinks.findFirst({ where: eq(leadTrackingLinks.code, code) });
}
