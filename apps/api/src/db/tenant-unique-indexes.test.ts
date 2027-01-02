import { WINGS_CLIENT_ID } from '@wings/shared';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createTestDatabase, type TestDatabase } from '../test/db.js';
import type { Database } from './client.js';
import {
  insightRuns,
  leadTrackingLinks,
  leads,
  metaLeadgenEvents,
  tenants,
} from './schema/index.js';

/**
 * The audit of 04/11/2026 (029-A02) found unique indexes that judged an
 * external id alone. With a second company, a `leadgen_id` or an RD deal id
 * from one would collide with the other's and a "find or create" could take
 * over the wrong company's row. The tenant now comes first in each index.
 */
let harness: TestDatabase;
let db: Database;
let other: string;

beforeAll(async () => {
  harness = await createTestDatabase();
  db = harness.db;
  const [created] = await db
    .insert(tenants)
    .values({ name: 'Empresa do Índice', slug: 'empresa-do-indice' })
    .returning({ id: tenants.id });
  other = created!.id;
}, 60_000);

afterAll(async () => {
  await harness?.drop();
});

const duplicate = (constraint: string) => ({ cause: expect.objectContaining({ constraint }) });

describe('unique indexes that now start with the tenant (029-A02)', () => {
  it('leads: source + external id repeats across companies, never inside one', async () => {
    await db.insert(leads).values({ source: 'manual', externalId: 'shared-ext' });
    await expect(
      db.insert(leads).values({ tenantId: other, source: 'manual', externalId: 'shared-ext' }),
    ).resolves.toBeDefined();
    await expect(
      db.insert(leads).values({ source: 'manual', externalId: 'shared-ext' }),
    ).rejects.toMatchObject(duplicate('leads_source_external_uq'));
  });

  it('leads: an RD deal id repeats across companies, never inside one', async () => {
    await db.insert(leads).values({ source: 'manual', rdDealId: 'rd-shared' });
    await expect(
      db.insert(leads).values({ tenantId: other, source: 'manual', rdDealId: 'rd-shared' }),
    ).resolves.toBeDefined();
    await expect(
      db.insert(leads).values({ source: 'manual', rdDealId: 'rd-shared' }),
    ).rejects.toMatchObject(duplicate('leads_rd_deal_uq'));
  });

  it('tracking links: the same code repeats across companies, never inside one', async () => {
    const link = {
      clientId: WINGS_CLIENT_ID,
      channel: 'site',
      code: 'SHR01',
      phone: '5500000000000',
    };
    await db.insert(leadTrackingLinks).values(link);
    await expect(
      db.insert(leadTrackingLinks).values({ ...link, tenantId: other }),
    ).resolves.toBeDefined();
    await expect(db.insert(leadTrackingLinks).values(link)).rejects.toMatchObject(
      duplicate('lead_tracking_links_code_uq'),
    );
  });

  it('Meta leadgen events: the same leadgen id repeats across companies, never inside one', async () => {
    await db.insert(metaLeadgenEvents).values({ leadgenId: 'lg-shared' });
    await expect(
      db.insert(metaLeadgenEvents).values({ tenantId: other, leadgenId: 'lg-shared' }),
    ).resolves.toBeDefined();
    await expect(
      db.insert(metaLeadgenEvents).values({ leadgenId: 'lg-shared' }),
    ).rejects.toMatchObject(duplicate('meta_leadgen_events_leadgen_uq'));
  });

  it('scheduled insight runs: the same week repeats across companies, never inside one', async () => {
    const run = { kind: 'insights' as const, trigger: 'schedule' as const, weekKey: '2026-W49' };
    await db.insert(insightRuns).values(run);
    await expect(db.insert(insightRuns).values({ ...run, tenantId: other })).resolves.toBeDefined();
    await expect(db.insert(insightRuns).values(run)).rejects.toMatchObject(
      duplicate('marketing_insight_runs_schedule_week_uq'),
    );
  });
});
