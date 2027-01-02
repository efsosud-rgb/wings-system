import { normalizeBrazilianPhone, normalizeEmail, resolveLeadEntered } from '@wings/shared';
import { and, asc, eq, gte, notInArray, sql } from 'drizzle-orm';
import type { Database } from '../../db/client.js';
import { jobs, leadEvents, leads } from '../../db/schema/index.js';
import { announceNewLead } from './crm-alerts.js';
import {
  attachLeadContact,
  companyVisibleTo,
  contactOnForeignDeal,
  findOrCreateCompany,
  numberInAttendance,
} from './contacts.js';
import {
  announceStageEntered,
  ensureFirstContactTask,
  entryStageOf,
  nextInRotation,
} from './crm.js';
import { scheduleLeadChecks } from './field-checks.js';
import {
  attributionColumns,
  CHECKED_COLUMNS,
  CompanyHiddenError,
  fillGaps,
  ForeignLeadError,
  isStaleArrival,
  isWorkableLead,
  NumberInAttendanceError,
  RD_ECHO_WINDOW_MS,
  SITE_FORM_RETURN_MIN_AGE_MS,
  storedFields,
  withFormFields,
  type IncomingLead,
  type UpsertResult,
} from './lead-arrival.js';
import { registerLeadReturn } from './lead-return.js';
import type { Executor, LeadRow } from './lead-types.js';
import { markSuspectsAround } from './suspect.js';
import { enqueueTriage } from './triage-queue.js';
import { TRIAGE_SOURCES, leadTriageEnabled, scheduleLeadTriage } from './triage-schedule.js';

/** Whether the lead had a site form arrival within `RD_ECHO_WINDOW_MS`. */
async function recentSiteFormArrival(tx: Executor, leadId: string): Promise<boolean> {
  const event = await tx.query.leadEvents.findFirst({
    where: and(
      eq(leadEvents.leadId, leadId),
      eq(leadEvents.kind, 'lead.received.site_form'),
      gte(leadEvents.at, new Date(Date.now() - RD_ECHO_WINDOW_MS)),
    ),
    columns: { id: true },
  });
  return event !== undefined;
}

export async function upsertLead(db: Database, given: IncomingLead): Promise<UpsertResult> {
  const incoming = withFormFields(given);
  const result = await upsertLeadTx(db, incoming);
  // Checked on arrival, and again when a later arrival fills a checked field;
  // never for an import or the RD mirror (thousands at once would flood the
  // public lookups): those are checked on "Conferir de novo".
  const bulk = Boolean(incoming.importBatchId) || incoming.source === 'rd_crm';
  if (
    !bulk &&
    (result.created || result.filled.some((column) => CHECKED_COLUMNS.includes(column)))
  ) {
    scheduleLeadChecks(result.lead.id);
  }
  // A lead born in a stage starts that stage's automation rules, as entering it
  // would; an import and the RD mirror never do (they can bring thousands).
  if (
    result.created &&
    result.lead.stageId &&
    !incoming.importBatchId &&
    incoming.source !== 'rd_crm'
  )
    await announceStageEntered(result.lead);
  // A lead whose origin named no funnel goes to the Jev triage when it is on
  // (docs/leads/triagem-jev.md); the triage announces the arrival after placing
  // it, so the door's own notice would only double it. It was put in the triage's
  // list inside the transaction that made it, so nothing here can lose it.
  const triaged = result.triageQueued === true;
  if (result.created && !incoming.importBatchId && !result.stale && !triaged)
    await announceNewLead(db, result.lead);
  if (triaged) scheduleLeadTriage({ leadId: result.lead.id });
  if (result.created) await markSuspectsAround(db, result.lead.id);
  return result;
}

async function upsertLeadTx(db: Database, incoming: IncomingLead): Promise<UpsertResult> {
  return db.transaction(async (tx) => {
    const phone = normalizeBrazilianPhone(incoming.phone);
    const email = normalizeEmail(incoming.email);

    // A seller naming a company (059-A01): only one they already see is tied to the deal. A name
    // that exists in another team's deals answers as an unknown one, and throwing undoes the
    // found row's gap fill, so that team's record is left exactly as it was.
    const companyFor = async () => {
      if (!incoming.company?.name) return null;
      const found = await findOrCreateCompany(
        tx,
        incoming.company,
        incoming.event.actorEmployeeId ?? null,
      );
      if (
        found &&
        incoming.companyVisibleTo !== undefined &&
        !found.created &&
        !(await companyVisibleTo(tx, found.company.id, incoming.companyVisibleTo))
      )
        throw new CompanyHiddenError();
      return found;
    };

    // Two arrivals of the same person at once (webhook + import) must not both
    // create: each key is locked for the transaction, always in the same order.
    const keys = [
      incoming.externalId ? `lead:ext:${incoming.source}:${incoming.externalId}` : null,
      phone ? `lead:phone:${phone}` : null,
      email ? `lead:email:${email}` : null,
    ]
      .filter((key): key is string => key !== null)
      .sort();
    for (const key of keys) await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${key}))`);

    let existing: LeadRow | undefined;
    if (incoming.forceNew) {
      // Looked up by nothing: the insert below makes a lead of its own.
    } else if (incoming.externalId) {
      existing = await tx.query.leads.findFirst({
        where: and(eq(leads.source, incoming.source), eq(leads.externalId, incoming.externalId)),
      });
    }
    // The oldest lead of the phone (then of the e-mail); with `reopenClosed`,
    // the oldest one somebody can still work, so a person with a closed deal
    // and an open one lands on the open one.
    const byContact = async (column: typeof leads.phone | typeof leads.email, value: string) => {
      const rows = await tx.query.leads.findMany({
        where: eq(column, value),
        orderBy: asc(leads.createdAt),
        limit: incoming.reopenClosed ? 50 : 1,
      });
      return (incoming.reopenClosed ? rows.find(isWorkableLead) : undefined) ?? rows[0];
    };
    if (!existing && phone && !incoming.forceNew) existing = await byContact(leads.phone, phone);
    if (!existing && email && !incoming.forceNew) existing = await byContact(leads.email, email);

    if (
      existing &&
      incoming.mergeOnlyIfOwnedBy !== undefined &&
      existing.ownerEmployeeId !== incoming.mergeOnlyIfOwnedBy
    )
      throw new ForeignLeadError();
    // Nor through the contact: a person on another seller's deal is not tied to this one.
    if (
      incoming.mergeOnlyIfOwnedBy !== undefined &&
      (await contactOnForeignDeal(tx, { phone, email }, incoming.mergeOnlyIfOwnedBy))
    )
      throw new ForeignLeadError();
    // Nor a number someone is attending with no deal yet: the screen's "busy", decided here (WA-03).
    // A deal found by e-mail with no phone would take it as a gap, and the conversation with it.
    if (
      incoming.mergeOnlyIfOwnedBy !== undefined &&
      !existing?.phone &&
      phone &&
      (await numberInAttendance(tx, phone))
    )
      throw new NumberInAttendanceError();

    // The person is known, but their lead is closed or nobody works it: the
    // arrival opens a deal of its own (same contact, the two tied on the
    // timeline). A retry of the same external id always finds its own lead.
    let reopenedFrom: LeadRow | undefined;
    if (
      existing &&
      incoming.reopenClosed &&
      !(incoming.externalId && existing.externalId === incoming.externalId) &&
      !isWorkableLead(existing)
    ) {
      reopenedFrom = existing;
      existing = undefined;
    }

    if (existing) {
      const patch = fillGaps(existing, incoming);
      if (!existing.companyId && incoming.company?.name) {
        const company = await companyFor();
        if (company) patch.companyId = company.company.id;
      }
      const [updated] = await tx
        .update(leads)
        .set({ ...patch, updatedAt: new Date() })
        .where(eq(leads.id, existing.id))
        .returning();
      const lead = updated ?? existing;
      await attachLeadContact(tx, lead, incoming.event.actorEmployeeId ?? null);
      await tx.insert(leadEvents).values({
        leadId: lead.id,
        kind: incoming.event.kind,
        actorEmployeeId: incoming.event.actorEmployeeId ?? null,
        detail: {
          ...(incoming.event.detail ?? {}),
          matched: 'existing',
          filled: Object.keys(patch),
        },
      });
      // The person of a lead that already exists filled the site form again: their seller gets a
      // return task and the notice, at most one of each per lead a day (`registerLeadReturn`). Only
      // this door, by Eric's decision of 21/10/2026, and not for the same form sent twice in a row.
      // The answer is on the timeline above whatever the limit decides.
      const returned =
        incoming.source === 'site_form' &&
        Date.now() - lead.createdAt.getTime() >= SITE_FORM_RETURN_MIN_AGE_MS;
      const returnOutcome = returned
        ? await registerLeadReturn(tx, lead, { phone, email })
        : undefined;
      // RD's echo of a site form submission queues no research (`RD_ECHO_WINDOW_MS`): decided here,
      // on the lead this transaction found, never from a read before it.
      const echo = incoming.source === 'rd_station' && (await recentSiteFormArrival(tx, lead.id));
      const needsResearch =
        !incoming.skipResearch &&
        !echo &&
        (lead.enrichmentState === 'none' || lead.enrichmentState === 'failed');
      const researched = needsResearch ? await enqueueResearch(tx, lead.id, null) : null;
      return {
        lead: researched ?? lead,
        created: false,
        researchQueued: researched !== null,
        filled: Object.keys(patch),
        returned,
        returnOutcome,
      };
    }

    // A lead born here starts in the first stage of its funnel and, with no
    // owner, goes to the next seller in the funnel's rotation.
    const pipeline = incoming.pipeline ?? null;
    const distribute =
      incoming.distribute ?? (!incoming.importBatchId && incoming.source !== 'rd_crm');
    const entryStage =
      pipeline && !incoming.importBatchId && incoming.source !== 'rd_crm'
        ? await entryStageOf(tx, pipeline)
        : undefined;
    const assignedTo =
      distribute && pipeline && !incoming.ownerEmployeeId
        ? await nextInRotation(tx, pipeline)
        : null;
    const company = await companyFor();
    const [created] = await tx
      .insert(leads)
      .values({
        clientId: incoming.clientId,
        clientMapped: incoming.clientMapped,
        name: incoming.name?.trim() || null,
        email,
        phone,
        ownerEmployeeId: incoming.ownerEmployeeId ?? assignedTo ?? null,
        ...(entryStage && !incoming.importBatchId && incoming.source !== 'rd_crm'
          ? {
              stageId: entryStage.id,
              stage: entryStage.name,
              stageOrder: entryStage.position,
              stageChangedAt: new Date(),
            }
          : {}),
        // Run from here from birth when the Wings System decided something
        // (its entry stage, its owner); else RD's follow-up still mirrors it.
        managedBy: incoming.source !== 'rd_crm' && (entryStage || assignedTo) ? 'wings' : 'rd',
        source: incoming.source,
        channel: incoming.channel ?? null,
        landingPage: incoming.landingPage ?? null,
        campaignId: incoming.campaignId ?? null,
        campaignName: incoming.campaignName ?? null,
        formId: incoming.formId ?? null,
        trackingLinkId: incoming.trackingLinkId ?? null,
        externalId: incoming.externalId ?? null,
        firstMessage: incoming.firstMessage ?? null,
        whatsappProfileName: incoming.whatsappProfileName ?? null,
        whatsappPhotoUrl: incoming.whatsappPhotoUrl ?? null,
        city: incoming.city?.trim().slice(0, 120) || null,
        formAnswers: incoming.formAnswers ?? null,
        trafficSource: incoming.trafficSource?.trim().slice(0, 200) || null,
        conversionIdentifier: incoming.conversionIdentifier?.trim().slice(0, 200) || null,
        ...storedFields(incoming.fields),
        legalBasis: incoming.legalBasis ?? null,
        consentedAt: incoming.consentedAt ?? null,
        consentSource: incoming.consentSource ?? null,
        consentText: incoming.consentText ?? null,
        pipeline: incoming.pipeline ?? null,
        brand: incoming.brand ?? null,
        companyId: company?.company.id ?? null,
        valueCents: typeof incoming.valueCents === 'number' ? incoming.valueCents : null,
        ...attributionColumns(incoming.attribution),
        ...(incoming.arrivedAt ? { createdAt: incoming.arrivedAt } : {}),
        ...resolveLeadEntered(incoming),
        importBatchId: incoming.importBatchId ?? null,
      })
      .returning();
    if (!created) throw new Error('lead insert returned no row');
    await attachLeadContact(tx, created, incoming.event.actorEmployeeId ?? null);
    await tx.insert(leadEvents).values({
      leadId: created.id,
      kind: incoming.event.kind,
      actorEmployeeId: incoming.event.actorEmployeeId ?? null,
      detail: {
        ...(incoming.event.detail ?? {}),
        matched: reopenedFrom ? 'reopened' : 'new',
        clientMapped: incoming.clientMapped,
        ...(created.stageId ? { stageId: created.stageId } : {}),
        ...(reopenedFrom ? { reopenedFrom: reopenedFrom.id } : {}),
      },
    });
    if (reopenedFrom) {
      await tx.insert(leadEvents).values({
        leadId: reopenedFrom.id,
        kind: 'lead.reopened_as',
        actorEmployeeId: incoming.event.actorEmployeeId ?? null,
        detail: {
          newLeadId: created.id,
          source: incoming.source,
          reason:
            reopenedFrom.won !== null || reopenedFrom.closedAt !== null ? 'closed' : 'unworked',
        },
      });
    }
    if (assignedTo) {
      await tx.insert(leadEvents).values({
        leadId: created.id,
        kind: 'lead.owner_changed',
        detail: { from: null, to: assignedTo, source: 'rotation' },
      });
    }
    const stale = isStaleArrival(incoming);
    if (distribute && created.ownerEmployeeId && !stale) {
      await ensureFirstContactTask(tx, created, incoming.event.actorEmployeeId ?? null);
    }
    const reopened = reopenedFrom ? { reopenedFromLeadId: reopenedFrom.id } : {};
    // Born without a funnel at a door the Jev triage reads: it goes on the triage's list now,
    // with the lead, so a restart or an error before the triage runs cannot leave it
    // without a funnel and without a notice.
    const triageQueued =
      !created.pipeline &&
      !incoming.importBatchId &&
      !stale &&
      TRIAGE_SOURCES.has(incoming.source) &&
      leadTriageEnabled();
    if (triageQueued) await enqueueTriage(tx, { leadId: created.id });
    if (incoming.skipResearch)
      return {
        lead: created,
        created: true,
        researchQueued: false,
        filled: [],
        assignedTo,
        stale,
        triageQueued,
        ...reopened,
      };
    const researched = await enqueueResearch(tx, created.id, null);
    return {
      lead: researched ?? created,
      created: true,
      researchQueued: true,
      filled: [],
      assignedTo,
      stale,
      triageQueued,
      ...reopened,
    };
  });
}

/**
 * Queues the worker's `enrich_lead` job and marks the lead as waiting for it. The mark is
 * taken first, by a conditional update, so two requests at once (a double click on
 * "Pesquisar de novo", two arrivals together) queue ONE job: the second finds the lead
 * already pending or running and gets null, and no job is created for it.
 */
export async function enqueueResearch(
  db: Executor,
  leadId: string,
  actorEmployeeId: string | null,
): Promise<LeadRow | null> {
  return db.transaction(async (tx) => {
    const [claimed] = await tx
      .update(leads)
      .set({ enrichmentState: 'pending', enrichmentError: null, updatedAt: new Date() })
      .where(and(eq(leads.id, leadId), notInArray(leads.enrichmentState, ['pending', 'running'])))
      .returning({ id: leads.id });
    if (!claimed) return null;
    const [job] = await tx
      .insert(jobs)
      .values({ type: 'enrich_lead', input: { leadId } })
      .returning({ id: jobs.id });
    if (!job) throw new Error('enrich_lead job was not created');
    const [lead] = await tx
      .update(leads)
      .set({ enrichmentJobId: job.id })
      .where(eq(leads.id, leadId))
      .returning();
    await tx.insert(leadEvents).values({
      leadId,
      kind: 'research.queued',
      actorEmployeeId,
      detail: { jobId: job.id },
    });
    return lead ?? null;
  });
}
