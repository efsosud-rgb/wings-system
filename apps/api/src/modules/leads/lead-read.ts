import {
  EMPTY_FACTS,
  rdDealUrl,
  type EnrichmentFacts,
  type FoundLink,
  type Lead,
  type LeadActivity,
  type LeadChannel,
  type LeadChecks,
  type LeadEnteredSource,
  type LeadEvent,
  type LeadLegalBasis,
  type LeadNote,
  type LeadOriginAd,
  type LeadOriginUtm,
  type LeadPipeline,
  type LeadSource,
  type LeadStageHistoryEntry,
  type LeadSuspectReason,
  type LeadTask,
  type ScoreCriterion,
} from '@wings/shared';
import { and, desc, eq, inArray, sql } from 'drizzle-orm';
import type { Database } from '../../db/client.js';
import {
  adAds,
  adCampaigns,
  adSets,
  clients,
  crmCompanies,
  crmEmailInbound,
  employees,
  leadEnrichmentLedger,
  leadEvents,
  leadTrackingLinks,
  leads,
} from '../../db/schema/index.js';
import { activitiesOf } from './activities.js';
import { contactsOfLead } from './contacts.js';
import { notesOf, stageHistoryOf, tasksOf } from './crm.js';
import { instagramCheckOf } from './instagram-check.js';
import type { LeadRow } from './lead-types.js';

const asCriteria = (value: unknown): ScoreCriterion[] =>
  Array.isArray(value) ? (value as ScoreCriterion[]) : [];
const asLinks = (value: unknown): FoundLink[] =>
  Array.isArray(value) ? (value as FoundLink[]) : [];
const asFacts = (value: unknown): EnrichmentFacts | null =>
  value && typeof value === 'object'
    ? { ...EMPTY_FACTS, ...(value as Partial<EnrichmentFacts>) }
    : null;

export const iso = (date: Date | null) => date?.toISOString() ?? null;

export function toLead(
  row: LeadRow,
  extra: {
    clientName: string;
    trackingCode: string | null;
    costUsdMicro: number;
    ownerName?: string | null;
    company?: Lead['company'];
    contacts?: Lead['contacts'];
    /** Names of the ad objects the lead names, by external id (`adNamesOf`). */
    adNames?: AdNames;
  },
): Lead {
  return {
    id: row.id,
    name: row.name,
    email: row.email,
    phone: row.phone,
    city: row.city,
    formAnswers:
      row.formAnswers && typeof row.formAnswers === 'object'
        ? (row.formAnswers as Record<string, string>)
        : null,
    fields: {
      instagram: row.instagram,
      website: row.website,
      companyName: row.companyName,
      cnpj: row.companyCnpj,
    },
    checks:
      row.fieldChecks && typeof row.fieldChecks === 'object' ? (row.fieldChecks as LeadChecks) : {},
    status: 'new',
    ownerEmployeeId: row.ownerEmployeeId,
    firstMessage: row.firstMessage,
    whatsapp:
      row.whatsappProfileName || row.whatsappPhotoUrl
        ? { profileName: row.whatsappProfileName, photoUrl: row.whatsappPhotoUrl }
        : null,
    origin: {
      clientId: row.clientId,
      clientName: extra.clientName,
      clientMapped: row.clientMapped,
      source: row.source as LeadSource,
      channel: (row.channel as LeadChannel | null) ?? null,
      landingPage: row.landingPage,
      campaignId: row.campaignId,
      campaignName: row.campaignName,
      formId: row.formId,
      trackingCode: extra.trackingCode,
      externalId: row.externalId,
      ad: originAdOf(row, extra.adNames),
      utm: originUtmOf(row),
      trafficSource: row.trafficSource,
      conversionIdentifier: row.conversionIdentifier,
    },
    pipeline: (row.pipeline as LeadPipeline | null) ?? null,
    brand: row.brand,
    valueCents: row.valueCents,
    expectedCloseAt: row.expectedCloseAt,
    company: extra.company ?? null,
    contacts: extra.contacts ?? [],
    work: {
      stageId: row.stageId,
      stage: row.stage,
      stageChangedAt: iso(row.stageChangedAt),
      won: row.won,
      closedAt: iso(row.closedAt),
      lostReason: row.lostReason,
      ownerName: extra.ownerName ?? null,
      managedBy: row.managedBy === 'rd' ? 'rd' : 'wings',
    },
    crm: row.rdDealId
      ? {
          rdDealId: row.rdDealId,
          rdUrl: rdDealUrl(row.rdDealId),
          rdPipeline: row.rdPipeline,
          stage: row.stage,
          stageOrder: row.stageOrder,
          stageChangedAt: iso(row.stageChangedAt),
          firstContactAt: iso(row.firstContactAt),
          won: row.won,
          closedAt: iso(row.closedAt),
          lostReason: row.lostReason,
          ownerName: extra.ownerName ?? null,
          syncedAt: iso(row.rdSyncedAt),
        }
      : null,
    consent: {
      legalBasis: (row.legalBasis as LeadLegalBasis | null) ?? null,
      consentedAt: row.consentedAt?.toISOString() ?? null,
      source: row.consentSource,
      text: row.consentText,
    },
    googlePlaceId: row.googlePlaceId,
    research: {
      state: row.enrichmentState as Lead['research']['state'],
      summary: row.enrichmentSummary,
      score: row.enrichmentScore,
      criteria: asCriteria(row.enrichmentCriteria),
      links: asLinks(row.enrichmentLinks),
      facts: asFacts(row.enrichmentFacts),
      error: row.enrichmentError,
      updatedAt: row.enrichedAt?.toISOString() ?? null,
      costUsd: extra.costUsdMicro / 1_000_000,
    },
    aiSummary:
      row.aiSummary && typeof row.aiSummary === 'object'
        ? (row.aiSummary as Lead['aiSummary'])
        : null,
    suspect:
      row.suspectAt && !row.suspectClearedAt
        ? {
            reasons: (row.suspectReasons ?? []) as LeadSuspectReason[],
            at: row.suspectAt.toISOString(),
          }
        : null,
    instagramCheck: instagramCheckOf(row),
    enteredAt: row.enteredAt.toISOString(),
    enteredAtSource: row.enteredAtSource as LeadEnteredSource,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

export interface AdNames {
  campaign: string | null;
  adSet: string | null;
  ad: string | null;
}

function originAdOf(row: LeadRow, names: AdNames | undefined): LeadOriginAd | null {
  const ref = (externalId: string | null, name: string | null | undefined) =>
    externalId ? { externalId, name: name ?? null } : null;
  const campaign = ref(row.adCampaignExternalId, names?.campaign ?? row.campaignName);
  const adSet = ref(row.adSetExternalId, names?.adSet);
  const ad = ref(row.adExternalId, names?.ad);
  if (!campaign && !adSet && !ad && !row.adPlatform) return null;
  return { platform: row.adPlatform, campaign, adSet, ad };
}

function originUtmOf(row: LeadRow): LeadOriginUtm | null {
  const utm = {
    source: row.utmSource,
    medium: row.utmMedium,
    campaign: row.utmCampaign,
    content: row.utmContent,
    term: row.utmTerm,
  };
  return Object.values(utm).some(Boolean) ? utm : null;
}

/**
 * The names of the campaign, ad set and ad a lead names by platform id, from
 * our copy of the ad accounts (Meta's adId → ad_ads → its set and campaign).
 */
export async function adNamesOf(db: Database, row: LeadRow): Promise<AdNames | undefined> {
  if (!row.adExternalId && !row.adSetExternalId && !row.adCampaignExternalId) return undefined;
  const [ad, adSet, campaign] = await Promise.all([
    row.adExternalId
      ? db
          .select({ name: adAds.name, setId: adAds.adSetId, campaignId: adAds.campaignId })
          .from(adAds)
          .where(eq(adAds.externalId, row.adExternalId))
          .limit(1)
          .then((rows) => rows[0])
      : Promise.resolve(undefined),
    row.adSetExternalId
      ? db
          .select({ name: adSets.name })
          .from(adSets)
          .where(eq(adSets.externalId, row.adSetExternalId))
          .limit(1)
          .then((rows) => rows[0])
      : Promise.resolve(undefined),
    row.adCampaignExternalId
      ? db
          .select({ name: adCampaigns.name })
          .from(adCampaigns)
          .where(eq(adCampaigns.externalId, row.adCampaignExternalId))
          .limit(1)
          .then((rows) => rows[0])
      : Promise.resolve(undefined),
  ]);
  return { campaign: campaign?.name ?? null, adSet: adSet?.name ?? null, ad: ad?.name ?? null };
}

export interface LoadedLead {
  lead: Lead;
  events: LeadEvent[];
  notes: LeadNote[];
  tasks: LeadTask[];
  history: LeadStageHistoryEntry[];
  activities: LeadActivity[];
}

export async function loadLead(db: Database, id: string): Promise<LoadedLead | null> {
  const row = await db.query.leads.findFirst({ where: eq(leads.id, id) });
  if (!row) return null;
  const [notes, tasks, history, activities, contacts, company] = await Promise.all([
    notesOf(db, row.id),
    tasksOf(db, row.id),
    stageHistoryOf(db, row.id),
    activitiesOf(db, row.id),
    contactsOfLead(db, row.id),
    row.companyId
      ? db.query.crmCompanies.findFirst({
          where: eq(crmCompanies.id, row.companyId),
          columns: { id: true, name: true, clientId: true },
        })
      : Promise.resolve(undefined),
  ]);
  const [client, link, cost, events, owner, adNames] = await Promise.all([
    db.query.clients.findFirst({ where: eq(clients.id, row.clientId) }),
    row.trackingLinkId
      ? db.query.leadTrackingLinks.findFirst({
          where: eq(leadTrackingLinks.id, row.trackingLinkId),
        })
      : Promise.resolve(undefined),
    db
      .select({ total: sql<number>`coalesce(sum(${leadEnrichmentLedger.usdMicro}), 0)::int` })
      .from(leadEnrichmentLedger)
      .where(eq(leadEnrichmentLedger.leadId, row.id)),
    db
      .select()
      .from(leadEvents)
      .where(eq(leadEvents.leadId, row.id))
      .orderBy(desc(leadEvents.at))
      .limit(50),
    row.ownerEmployeeId
      ? db.query.employees.findFirst({
          where: eq(employees.id, row.ownerEmployeeId),
          columns: { fullName: true },
        })
      : Promise.resolve(undefined),
    adNamesOf(db, row),
  ]);
  // A lead's e-mail shows its text in the history too; the text itself stays only in its own table.
  const inboundIds = events
    .filter((event) => event.kind === 'lead.email_received')
    .map((event) => (event.detail as { inboundId?: unknown } | null)?.inboundId)
    .filter((value): value is string => typeof value === 'string');
  const inboundText = new Map(
    inboundIds.length
      ? (
          await db
            .select({ id: crmEmailInbound.id, body: crmEmailInbound.body })
            .from(crmEmailInbound)
            .where(and(eq(crmEmailInbound.leadId, row.id), inArray(crmEmailInbound.id, inboundIds)))
        ).map((r) => [r.id, r.body] as const)
      : [],
  );
  return {
    lead: toLead(row, {
      adNames,
      clientName: client?.name ?? 'Cliente',
      trackingCode: link?.code ?? null,
      costUsdMicro: cost[0]?.total ?? 0,
      ownerName: owner?.fullName ?? null,
      company: company ?? null,
      contacts,
    }),
    events: events.map((event) => {
      const detail = (event.detail ?? {}) as Record<string, unknown>;
      const text =
        typeof detail.inboundId === 'string' ? inboundText.get(detail.inboundId) : undefined;
      return {
        id: event.id,
        at: event.at.toISOString(),
        kind: event.kind,
        detail: text === undefined ? detail : { ...detail, text },
      };
    }),
    notes,
    tasks,
    history,
    activities,
  };
}
