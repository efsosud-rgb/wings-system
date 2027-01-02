import {
  INACTIVE_OWNER,
  NO_OWNER,
  type FunnelSummary,
  type InstagramListFilter,
  type LeadChannel,
  type LeadEnteredSource,
  type LeadListItem,
  type LeadOutcome,
  type LeadPipeline,
  type LeadSource,
} from '@wings/shared';
import { and, asc, desc, eq, gte, isNotNull, isNull, lt, sql } from 'drizzle-orm';
import type { Database } from '../../db/client.js';
import {
  clients,
  crmCompanies,
  employees,
  leads,
  rdCrmDeals,
  rdUserMap,
} from '../../db/schema/index.js';
import { firstContactOverdueSql } from './crm.js';
import { iso } from './lead-read.js';

export interface LeadListFilter {
  q?: string;
  clientId?: string;
  source?: LeadSource;
  pipeline?: LeadPipeline;
  stage?: string;
  /** An employee id, or INACTIVE_OWNER. */
  owner?: string;
  outcome?: LeadOutcome;
  staleDays?: number;
  /** Only deals past their first-contact deadline while still in the entry stage (`firstContactOverdueSql`). */
  firstContactOverdue?: boolean;
  createdFrom?: string;
  createdTo?: string;
  activityDays?: number;
  campaign?: string;
  sort?: 'recent' | 'oldest' | 'value_desc' | 'value_asc' | 'stage_time' | 'next_task' | 'name';
  /** Only deals whose Instagram check says suspect and/or fake (a person's correction counts). */
  instagram?: InstagramListFilter;
  /** Set when the caller's scope is `own`, or when the caller asked for "Minhas". */
  ownerEmployeeId?: string;
}

/** The next open task of a lead (title and due time), as a JSON subquery. */
export const nextTaskSql = sql<{
  title: string;
  dueAt: string;
} | null>`(select json_build_object('title', t.title, 'dueAt', to_char(t.due_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"')) from lead_tasks t where t.lead_id = ${leads.id} and t.done_at is null order by t.due_at asc limit 1)`;
export const lastActivitySql = sql<
  string | null
>`(select max(e.at) from lead_events e where e.lead_id = ${leads.id})`;
export const contactNameSql = sql<
  string | null
>`(select c.name from lead_contacts lc join crm_contacts cc on cc.id = lc.contact_id join crm_contacts c on c.id = coalesce(cc.merged_into_id, cc.id) where lc.lead_id = ${leads.id} order by lc."primary" desc, lc.created_at asc limit 1)`;

export function listOrder(sort: LeadListFilter['sort']) {
  switch (sort) {
    case 'oldest':
      return [asc(leads.enteredAt)];
    case 'value_desc':
      return [sql`${leads.valueCents} desc nulls last`, desc(leads.enteredAt)];
    case 'value_asc':
      return [sql`${leads.valueCents} asc nulls last`, desc(leads.enteredAt)];
    case 'stage_time':
      return [sql`${leads.stageChangedAt} asc nulls last`, desc(leads.enteredAt)];
    case 'next_task':
      return [
        sql`(select min(t.due_at) from lead_tasks t where t.lead_id = ${leads.id} and t.done_at is null) asc nulls last`,
        desc(leads.enteredAt),
      ];
    case 'name':
      return [sql`lower(coalesce(${leads.name}, '')) asc`];
    default:
      return [desc(leads.enteredAt)];
  }
}

export const LEAD_LIST_LIMIT = 200;

/**
 * An RD deal whose owner is no one of ours who still works it (Eric, 01/10):
 * no owner, an RD user inactive in RD or marked as gone, or one not linked to
 * an employee. Nothing is reassigned; this only names them.
 */
const ownerInactive = sql<boolean>`(${leads.rdDealId} is not null and (${leads.ownerEmployeeId} is null or exists (select 1 from ${rdUserMap} where ${rdUserMap.rdUserId} = ${leads.rdOwnerId} and (not ${rdUserMap.rdActive} or ${rdUserMap.departedAt} is not null))))`;

export function listConditions(filter: LeadListFilter) {
  const conditions = [];
  if (filter.createdFrom)
    conditions.push(gte(leads.enteredAt, new Date(`${filter.createdFrom}T00:00:00-03:00`)));
  if (filter.createdTo)
    conditions.push(lt(leads.enteredAt, new Date(`${filter.createdTo}T23:59:59.999-03:00`)));
  if (filter.activityDays)
    conditions.push(
      sql`${lastActivitySql} >= ${new Date(Date.now() - filter.activityDays * 86_400_000)}`,
    );
  if (filter.campaign) {
    const needle = `%${filter.campaign.toLowerCase()}%`;
    conditions.push(
      sql`(lower(coalesce(${leads.campaignName}, '')) like ${needle} or coalesce(${leads.campaignId}, '') = ${filter.campaign} or lower(coalesce(${leads.utmCampaign}, '')) like ${needle})`,
    );
  }
  if (filter.ownerEmployeeId) conditions.push(eq(leads.ownerEmployeeId, filter.ownerEmployeeId));
  if (filter.owner === INACTIVE_OWNER) conditions.push(ownerInactive);
  else if (filter.owner === NO_OWNER) conditions.push(isNull(leads.ownerEmployeeId));
  else if (filter.owner) conditions.push(eq(leads.ownerEmployeeId, filter.owner));
  if (filter.instagram) {
    conditions.push(
      filter.instagram === 'suspeito_ou_falso'
        ? sql`${leads.instagramVerdictEffective} is not null`
        : eq(leads.instagramVerdictEffective, filter.instagram),
    );
  }
  if (filter.clientId) conditions.push(eq(leads.clientId, filter.clientId));
  if (filter.source) conditions.push(eq(leads.source, filter.source));
  if (filter.pipeline) conditions.push(eq(leads.pipeline, filter.pipeline));
  if (filter.stage) conditions.push(eq(leads.stage, filter.stage));
  if (filter.outcome === 'open') conditions.push(isNull(leads.won));
  if (filter.outcome === 'won') conditions.push(eq(leads.won, true));
  if (filter.outcome === 'lost') conditions.push(eq(leads.won, false));
  if (filter.staleDays) {
    // Only open leads whose stage time is known: an unknown one is not "stale", it is unknown.
    conditions.push(isNull(leads.won));
    conditions.push(lt(leads.stageChangedAt, new Date(Date.now() - filter.staleDays * 86_400_000)));
  }
  if (filter.firstContactOverdue) conditions.push(firstContactOverdueSql(new Date()));
  if (filter.q) {
    const needle = `%${filter.q.toLowerCase()}%`;
    const digits = filter.q.replace(/\D/g, '');
    conditions.push(
      digits.length >= 4
        ? sql`(lower(coalesce(${leads.name}, '')) like ${needle} or coalesce(${leads.email}, '') like ${needle} or coalesce(${leads.phone}, '') like ${`%${digits}%`} or exists (select 1 from crm_companies c where c.id = ${leads.companyId} and lower(c.name) like ${needle}))`
        : sql`(lower(coalesce(${leads.name}, '')) like ${needle} or coalesce(${leads.email}, '') like ${needle} or exists (select 1 from crm_companies c where c.id = ${leads.companyId} and lower(c.name) like ${needle}))`,
    );
  }
  return conditions.length > 0 ? and(...conditions) : undefined;
}

export async function listLeads(
  db: Database,
  filter: LeadListFilter,
  limit = LEAD_LIST_LIMIT,
): Promise<{ leads: LeadListItem[]; total: number }> {
  const where = listConditions(filter);
  const [rows, total] = await Promise.all([
    db
      .select({
        id: leads.id,
        name: leads.name,
        email: leads.email,
        phone: leads.phone,
        clientName: clients.name,
        clientMapped: leads.clientMapped,
        source: leads.source,
        channel: leads.channel,
        score: leads.enrichmentScore,
        researchState: leads.enrichmentState,
        enteredAt: leads.enteredAt,
        enteredAtSource: leads.enteredAtSource,
        createdAt: leads.createdAt,
        pipeline: leads.pipeline,
        brand: leads.brand,
        stage: leads.stage,
        won: leads.won,
        valueCents: leads.valueCents,
        expectedCloseAt: leads.expectedCloseAt,
        companyName: crmCompanies.name,
        city: leads.city,
        campaignName: leads.campaignName,
        lastActivityAt: lastActivitySql,
        nextTask: nextTaskSql,
        ownerEmployeeId: leads.ownerEmployeeId,
        ownerName: employees.fullName,
        ownerInactive,
        stageChangedAt: leads.stageChangedAt,
      })
      .from(leads)
      .innerJoin(clients, eq(clients.id, leads.clientId))
      .leftJoin(employees, eq(employees.id, leads.ownerEmployeeId))
      .leftJoin(crmCompanies, eq(crmCompanies.id, leads.companyId))
      .where(where)
      .orderBy(...listOrder(filter.sort))
      .limit(limit),
    db
      .select({ count: sql<number>`count(*)::int` })
      .from(leads)
      .where(where),
  ]);
  return {
    total: total[0]?.count ?? 0,
    leads: rows.map((row) => ({
      id: row.id,
      name: row.name,
      email: row.email,
      phone: row.phone,
      clientName: row.clientName,
      clientMapped: row.clientMapped,
      source: row.source as LeadSource,
      channel: (row.channel as LeadChannel | null) ?? null,
      score: row.score,
      researchState: row.researchState as LeadListItem['researchState'],
      enteredAt: row.enteredAt.toISOString(),
      enteredAtSource: row.enteredAtSource as LeadEnteredSource,
      createdAt: row.createdAt.toISOString(),
      pipeline: (row.pipeline as LeadPipeline | null) ?? null,
      brand: row.brand,
      stage: row.stage,
      won: row.won,
      valueCents: row.valueCents,
      expectedCloseAt: row.expectedCloseAt,
      companyName: row.companyName,
      city: row.city,
      campaignName: row.campaignName,
      lastActivityAt: row.lastActivityAt ? new Date(row.lastActivityAt).toISOString() : null,
      nextTask: row.nextTask,
      ownerEmployeeId: row.ownerEmployeeId,
      ownerName: row.ownerInactive ? null : row.ownerName,
      ownerInactive: Boolean(row.ownerInactive),
      stageChangedAt: iso(row.stageChangedAt),
    })),
  };
}

/**
 * The mini-funnel at the top of the Funil: per Expansão brand and for
 * Formatação, the leads that arrived in the last `days` days and how far they
 * got. "Reunião" comes from the RD mirror (`rd_crm_deals.reached_meeting`:
 * current stage at "Reunião realizada" or later, or won); a lead with no RD
 * deal counts as arrived only.
 */
export async function funnelSummary(
  db: Database,
  input: { days: number; ownerEmployeeId?: string },
): Promise<FunnelSummary> {
  const since = new Date(Date.now() - input.days * 86_400_000);
  const scope = input.ownerEmployeeId
    ? eq(leads.ownerEmployeeId, input.ownerEmployeeId)
    : undefined;
  const label = sql<string>`case when ${leads.pipeline} = 'formatacao' then 'Formatação' else coalesce(${leads.brand}, '(sem marca)') end`;
  const [rows, owners, stages, synced, inactive] = await Promise.all([
    db
      .select({
        pipeline: leads.pipeline,
        label,
        arrived: sql<number>`count(*)::int`,
        worked: sql<number>`(count(*) filter (where ${leads.stageOrder} > 1 or ${leads.won} is not null))::int`,
        meeting: sql<number>`(count(*) filter (where ${rdCrmDeals.reachedMeeting}))::int`,
        won: sql<number>`(count(*) filter (where ${leads.won} = true))::int`,
      })
      .from(leads)
      .leftJoin(rdCrmDeals, eq(rdCrmDeals.rdId, leads.rdDealId))
      .where(and(gte(leads.createdAt, since), isNotNull(leads.pipeline), scope))
      .groupBy(leads.pipeline, label),
    db
      .selectDistinct({ id: employees.id, name: employees.fullName })
      .from(leads)
      .innerJoin(employees, eq(employees.id, leads.ownerEmployeeId))
      .where(scope),
    db
      .selectDistinct({ pipeline: leads.pipeline, stage: leads.stage, order: leads.stageOrder })
      .from(leads)
      .where(and(isNotNull(leads.stage), isNotNull(leads.pipeline), scope)),
    db.select({ at: sql<string | null>`max(${leads.rdSyncedAt})` }).from(leads),
    db
      .select({ count: sql<number>`count(*)::int` })
      .from(leads)
      .where(and(ownerInactive, isNull(leads.won), scope)),
  ]);
  const syncedAt = synced[0]?.at ? new Date(synced[0].at) : null;
  return {
    days: input.days,
    rows: rows
      .map((row) => ({ ...row, pipeline: row.pipeline as LeadPipeline }))
      .sort((a, b) => a.pipeline.localeCompare(b.pipeline) || b.arrived - a.arrived),
    owners: owners.sort((a, b) => a.name.localeCompare(b.name, 'pt-BR')),
    inactiveOwnerOpen: inactive[0]?.count ?? 0,
    stages: stages
      .map((row) => ({
        pipeline: row.pipeline as LeadPipeline,
        stage: row.stage ?? '',
        order: row.order ?? 0,
      }))
      .sort((a, b) => a.pipeline.localeCompare(b.pipeline) || a.order - b.order),
    syncedAt: syncedAt?.toISOString() ?? null,
  };
}
