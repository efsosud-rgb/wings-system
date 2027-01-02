import {
  extractLeadFields,
  isValidCnpj,
  normalizeBrazilianPhone,
  normalizeCnpj,
  normalizeEmail,
  normalizeInstagram,
  normalizeWebsite,
  type LeadChannel,
  type LeadEnteredSource,
  type LeadFields,
  type LeadLegalBasis,
  type LeadPipeline,
  type LeadSource,
} from '@wings/shared';
import type { leads } from '../../db/schema/index.js';
import type { LeadReturnOutcome } from './lead-return.js';
import type { LeadRow } from './lead-types.js';

export interface IncomingLead {
  source: LeadSource;
  name?: string | null;
  email?: string | null;
  phone?: string | null;
  clientId: string;
  clientMapped: boolean;
  channel?: LeadChannel | null;
  landingPage?: string | null;
  campaignId?: string | null;
  campaignName?: string | null;
  formId?: string | null;
  trackingLinkId?: string | null;
  externalId?: string | null;
  firstMessage?: string | null;
  whatsappProfileName?: string | null;
  whatsappPhotoUrl?: string | null;
  city?: string | null;
  /** A form's other answers (question -> answer), without the contact fields. */
  formAnswers?: Record<string, string> | null;
  /** RD's origin label for the visit or the deal (`leads.traffic_source`). */
  trafficSource?: string | null;
  /** RD's `conversion_identifier`, or the site form's page (`leads.conversion_identifier`). */
  conversionIdentifier?: string | null;
  /**
   * Form fields given by name (the site's form, Google's columns). Whatever is
   * missing is looked for in `formAnswers` by the text of the question.
   */
  fields?: LeadFields | null;
  legalBasis?: LeadLegalBasis | null;
  consentedAt?: Date | null;
  consentSource?: string | null;
  consentText?: string | null;
  ownerEmployeeId?: string | null;
  pipeline?: LeadPipeline | null;
  brand?: string | null;
  /** The company the deal is with, found or made by name/CNPJ (CRM núcleo). */
  company?: { name: string; cnpj?: string | null; city?: string | null } | null;
  valueCents?: number | null;
  /** When the person actually arrived, if earlier than now (an imported RD deal's creation); used only for a new lead. */
  arrivedAt?: Date | null;
  /**
   * When the person entered, by the source's own clock (Meta's `created_time`, the RD deal's
   * creation, the RD Marketing conversion, the moment a site form was sent), and whose clock it
   * is. Without both the lead is stored as 'received' at the moment the system got it. Used only
   * for a new lead: a later arrival never moves the date of a lead that already exists.
   */
  enteredAt?: Date | null;
  enteredAtSource?: LeadEnteredSource | null;
  /**
   * When the platform says the lead was made (Meta's `created_time`), if the system reads it
   * later. Older than STALE_ARRIVAL_HOURS: the lead still gets its owner from the rotation, but
   * no first-contact task and no arrival notice (a backfill is announced once per read instead).
   */
  originCreatedAt?: Date | null;
  /** The import run creating the lead (`leads.import_batch_id`); used only for a new lead. */
  importBatchId?: string | null;
  /**
   * A person typing the lead in who sees only their own leads (a seller): the arrival may merge into
   * an existing lead of the same phone or e-mail only when that lead is theirs. Another owner's
   * lead, or one nobody owns, throws `ForeignLeadError` and nothing is written or shown.
   */
  mergeOnlyIfOwnedBy?: string;
  /**
   * A seller (own scope) naming a company by hand: only one they already see is tied to the
   * deal; a name in another team's deals answers `company_not_found` (059-A01). Undefined for a
   * caller who sees every company, and for the doors where the person did not choose it.
   */
  companyVisibleTo?: string;
  /** An import (RD CRM) does not queue the paid research for every lead it brings. */
  skipResearch?: boolean;
  /**
   * Always a new lead, never merged into one of the same phone or e-mail
   * (Sofia: the phone's other deals are closed, or the open one is another
   * funnel or brand, and a closed deal or a sale is never reopened by her).
   */
  forceNew?: boolean;
  /**
   * A form arrival (Meta Lead Ads) whose phone or e-mail lands on a lead
   * nobody can work — closed (won or lost) or with neither owner nor stage —
   * opens a deal of its own instead of being attached to it: the funnel's
   * entry stage and rotation, the first-contact task, the same contact. An
   * open lead with an owner or in a stage still only gets its gaps filled.
   * Default off; never applies to a retry of the same external id.
   */
  reopenClosed?: boolean;
  /**
   * A new lead with a funnel and no owner goes to the next seller of the
   * funnel's rotation and gets the first-contact task (CRM Fase 1). Off for
   * the RD import (RD says the owner) and for Sofia's leads until she hands
   * them over. Default on.
   */
  distribute?: boolean;
  /** First touch: kept only when the lead has none yet, and then as a whole. */
  attribution?: LeadAttribution | null;
  /** The timeline entry for this arrival. `detail` carries ids and codes, never personal data. */
  event: { kind: string; detail?: Record<string, unknown>; actorEmployeeId?: string | null };
}

/** UTMs, click ids and ad ids as the conversion carried them (spec §1.4). */
export interface LeadAttribution {
  utmSource?: string | null;
  utmMedium?: string | null;
  utmCampaign?: string | null;
  utmContent?: string | null;
  utmTerm?: string | null;
  gclid?: string | null;
  fbclid?: string | null;
  gbraid?: string | null;
  wbraid?: string | null;
  adPlatform?: 'meta' | 'google' | 'tiktok' | null;
  adCampaignExternalId?: string | null;
  adSetExternalId?: string | null;
  adExternalId?: string | null;
  referrer?: string | null;
}

const ATTRIBUTION_KEYS = [
  'utmSource',
  'utmMedium',
  'utmCampaign',
  'utmContent',
  'utmTerm',
  'gclid',
  'fbclid',
  'gbraid',
  'wbraid',
  'adPlatform',
  'adCampaignExternalId',
  'adSetExternalId',
  'adExternalId',
  'referrer',
] as const satisfies readonly (keyof LeadAttribution & keyof LeadRow)[];

/** The attribution columns to write, trimmed and capped; empty when the conversion carried none. */
export function attributionColumns(
  attribution: LeadAttribution | null | undefined,
): Partial<LeadRow> {
  const columns: Partial<Record<(typeof ATTRIBUTION_KEYS)[number], string>> = {};
  for (const key of ATTRIBUTION_KEYS) {
    const value = attribution?.[key]?.trim();
    if (value) columns[key] = value.slice(0, 500);
  }
  return columns as Partial<LeadRow>;
}

const hasAttribution = (row: LeadRow) => ATTRIBUTION_KEYS.some((key) => row[key] !== null);

export interface UpsertResult {
  lead: LeadRow;
  created: boolean;
  /** True when a research job was queued by this call. */
  researchQueued: boolean;
  /** Columns this call filled on a lead that already existed (names only). */
  filled: string[];
  /** The seller the rotation gave a new lead to, when it did. */
  assignedTo?: string | null;
  /** A new lead that was already old when read (see `originCreatedAt`). */
  stale?: boolean;
  /** The closed or unworked lead of the same person this new deal was opened beside (`reopenClosed`). */
  reopenedFromLeadId?: string;
  /**
   * The lead was born without a funnel and waits in the Jev triage's list (written in the same
   * transaction): the door then leaves the arrival notice to the triage.
   */
  triageQueued?: boolean;
  /**
   * A lead that already existed, older than `SITE_FORM_RETURN_MIN_AGE_MS`, came back through the
   * site form; `returnOutcome` says what its seller was given (`registerLeadReturn`, in the same
   * transaction as the answer).
   */
  returned?: boolean;
  returnOutcome?: LeadReturnOutcome;
}

/**
 * A lead somebody can still work: open (no outcome) and with an owner or in a
 * stage. A closed one, or one with neither, is what `reopenClosed` opens a
 * new deal beside.
 */
export function isWorkableLead(row: {
  won: boolean | null;
  closedAt: Date | null;
  ownerEmployeeId: string | null;
  stageId: string | null;
  stage: string | null;
}): boolean {
  return (
    row.won === null &&
    row.closedAt === null &&
    (row.ownerEmployeeId !== null || row.stageId !== null || row.stage !== null)
  );
}

/** A lead older than this when the system reads it is a backfill, not an arrival. */
export const STALE_ARRIVAL_HOURS = 24;

export function isStaleArrival(
  incoming: { originCreatedAt?: Date | null },
  now = new Date(),
): boolean {
  return (
    incoming.originCreatedAt != null &&
    now.getTime() - incoming.originCreatedAt.getTime() > STALE_ARRIVAL_HOURS * 3_600_000
  );
}

/** Only the gaps: an existing value is never overwritten by a later arrival. */
export function fillGaps(
  existing: LeadRow,
  incoming: IncomingLead,
): Partial<typeof leads.$inferInsert> {
  const patch: Partial<typeof leads.$inferInsert> = {};
  const name = incoming.name?.trim() || null;
  if (!existing.name && name) patch.name = name;
  const email = normalizeEmail(incoming.email);
  if (!existing.email && email) patch.email = email;
  const phone = normalizeBrazilianPhone(incoming.phone);
  if (!existing.phone && phone) patch.phone = phone;
  if (!existing.whatsappProfileName && incoming.whatsappProfileName) {
    patch.whatsappProfileName = incoming.whatsappProfileName;
  }
  if (!existing.whatsappPhotoUrl && incoming.whatsappPhotoUrl)
    patch.whatsappPhotoUrl = incoming.whatsappPhotoUrl;
  if (!existing.firstMessage && incoming.firstMessage) patch.firstMessage = incoming.firstMessage;
  if (!existing.city && incoming.city) patch.city = incoming.city.trim().slice(0, 120);
  if (!existing.formAnswers && incoming.formAnswers) patch.formAnswers = incoming.formAnswers;
  if (!existing.trafficSource && incoming.trafficSource?.trim())
    patch.trafficSource = incoming.trafficSource.trim().slice(0, 200);
  if (!existing.conversionIdentifier && incoming.conversionIdentifier?.trim())
    patch.conversionIdentifier = incoming.conversionIdentifier.trim().slice(0, 200);
  const fields = storedFields(incoming.fields);
  if (!existing.instagram && fields.instagram) patch.instagram = fields.instagram;
  if (!existing.website && fields.website) patch.website = fields.website;
  if (!existing.companyName && fields.companyName) patch.companyName = fields.companyName;
  if (!existing.companyCnpj && fields.companyCnpj) patch.companyCnpj = fields.companyCnpj;
  if (!existing.legalBasis && incoming.legalBasis) {
    patch.legalBasis = incoming.legalBasis;
    patch.consentedAt = incoming.consentedAt ?? null;
    patch.consentSource = incoming.consentSource ?? null;
    patch.consentText = incoming.consentText ?? null;
  }
  // A lead nobody had mapped takes the client and channel of a later, mapped arrival.
  if (!existing.clientMapped && incoming.clientMapped) {
    patch.clientId = incoming.clientId;
    patch.clientMapped = true;
  }
  if (!existing.channel && incoming.channel) patch.channel = incoming.channel;
  if (!existing.trackingLinkId && incoming.trackingLinkId)
    patch.trackingLinkId = incoming.trackingLinkId;
  if (!existing.landingPage && incoming.landingPage) patch.landingPage = incoming.landingPage;
  if (!existing.campaignId && incoming.campaignId) {
    patch.campaignId = incoming.campaignId;
    patch.campaignName = incoming.campaignName ?? null;
  }
  if (!existing.formId && incoming.formId) patch.formId = incoming.formId;
  if (!existing.pipeline && incoming.pipeline) patch.pipeline = incoming.pipeline;
  if (!existing.brand && incoming.brand) patch.brand = incoming.brand;
  if (existing.valueCents === null && typeof incoming.valueCents === 'number')
    patch.valueCents = incoming.valueCents;
  if (!hasAttribution(existing)) Object.assign(patch, attributionColumns(incoming.attribution));
  return patch;
}

/**
 * Creates the lead, or finds the one it already is: same external id (a
 * retried webhook), else same phone, else same e-mail. A found lead gets its
 * gaps filled and the arrival on its timeline; a new one gets a research job.
 * A found lead whose research never ran, or failed, gets one too.
 */
/**
 * The five form fields (docs/leads/formularios.md): what came by name wins;
 * the rest is looked for in the answers by the text of the question. A name
 * or WhatsApp found there fills the lead's own name and phone when the
 * platform did not map them.
 */
export function withFormFields(incoming: IncomingLead): IncomingLead {
  const answers = Object.entries(incoming.formAnswers ?? {}).map(([question, answer]) => ({
    question,
    answer,
  }));
  const mapped = { ...extractLeadFields(answers), ...stripEmpty(incoming.fields ?? {}) };
  return {
    ...incoming,
    name: incoming.name?.trim() ? incoming.name : (mapped.name ?? incoming.name ?? null),
    phone: incoming.phone?.trim() ? incoming.phone : (mapped.whatsapp ?? incoming.phone ?? null),
    fields: mapped,
  };
}

/** A WhatsApp asked as a question of the form (not the platform's phone field). */
export function answersPhone(answers: Record<string, string> | null | undefined): string | null {
  const pairs = Object.entries(answers ?? {}).map(([question, answer]) => ({ question, answer }));
  return extractLeadFields(pairs).whatsapp ?? null;
}

const stripEmpty = (fields: LeadFields): LeadFields =>
  Object.fromEntries(Object.entries(fields).filter(([, v]) => typeof v === 'string' && v.trim()));

/** Column values: normalised when possible, else as typed (the check says what is wrong). */
export function storedFields(fields: LeadFields | null | undefined) {
  const text = (value: string | undefined, max: number) => value?.trim().slice(0, max) || null;
  const instagram = fields?.instagram;
  const website = fields?.website;
  const cnpj = fields?.cnpj;
  return {
    instagram: instagram ? (normalizeInstagram(instagram) ?? text(instagram, 120)) : null,
    website: website ? (normalizeWebsite(website) ?? text(website, 300)) : null,
    companyName: text(fields?.companyName, 200),
    companyCnpj: cnpj ? (isValidCnpj(cnpj) ? normalizeCnpj(cnpj) : text(cnpj, 30)) : null,
  };
}

export const CHECKED_COLUMNS = ['phone', 'website', 'instagram', 'companyCnpj'];

/** The phone or e-mail already belongs to a lead the person may not touch (see `mergeOnlyIfOwnedBy`). */
export class ForeignLeadError extends Error {
  constructor() {
    super('foreign_lead');
  }
}

/**
 * A seller's deal naming a company of another team's deals (see `IncomingLead.companyVisibleTo`):
 * the transaction is undone, so the found row keeps its gaps, and the answer is the same as an
 * unknown name (059-A01).
 */
export class CompanyHiddenError extends Error {
  constructor() {
    super('company_hidden');
  }
}

/**
 * A lead younger than this whose person fills the site form again sent the same form twice (a
 * double click, a retry on a slow network), not a person coming back: the answer stays on the
 * timeline, nobody is told and no return task is made (review of PR #13, 21/10/2026).
 */
export const SITE_FORM_RETURN_MIN_AGE_MS = 10 * 60 * 1000;

/**
 * RD Marketing logs each site form submission as a conversion of its own, 44 s to a few minutes
 * later. An RD arrival on a lead with a site form arrival this recent is that echo, and the site
 * form's own switch (`SITE_FORM_RESEARCH_ENABLED`) already decided whether to pay for the research:
 * the echo queues none. Later than this it is the person converting again, researched as before
 * when the lead never was.
 */
export const RD_ECHO_WINDOW_MS = 60 * 60 * 1000;

/** The phone is in a conversation Sofia or the team is attending, with no deal yet (WA-03). */
export class NumberInAttendanceError extends ForeignLeadError {}

/** The refusal of a seller's deal (or contact) on a number in attendance (WA-03). */
export const NUMBER_IN_ATTENDANCE_REPLY = {
  error: 'number_in_attendance',
  message:
    'Esta pessoa já está em atendimento (com a Sofia ou com a equipe) e ainda não tem negociação. Peça à Diretoria para passar a conversa a você.',
} as const;
