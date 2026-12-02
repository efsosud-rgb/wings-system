import { eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createTestDatabase, type TestDatabase } from '../test/db.js';
import { createEmployee } from '../test/factories.js';
import type { Database } from './client.js';
import { WINGS_TENANT_ID } from './schema/ads.js';
import { crmMeetings, leads, tenants } from './schema/index.js';

/**
 * The tables the audit of 04/11/2026 found without `tenant_id` (026-A04). A
 * query "the meetings of this company" could only be written by jumping to
 * the lead; now the column is on the table, filled from the parent.
 */
const TABLES = [
  'crm_meetings',
  'crm_meeting_analysis_runs',
  'crm_sequence_steps',
  'crm_stage_limits',
  'wa_conversation_reads',
  'sofia_ai_runs',
  'lead_contacts',
] as const;

let harness: TestDatabase;
let db: Database;

beforeAll(async () => {
  harness = await createTestDatabase();
  db = harness.db;
}, 60_000);

afterAll(async () => {
  await harness?.drop();
});

describe('tenant_id on the tables that had none', () => {
  it('exists, is required, defaults to the current tenant and points at tenants', async () => {
    const columns = await db.execute<{
      table_name: string;
      not_null: boolean;
      column_default: string | null;
    }>(sql`
      SELECT c.relname AS table_name,
             a.attnotnull AS not_null,
             pg_get_expr(d.adbin, d.adrelid) AS column_default
        FROM pg_attribute a
        JOIN pg_class c ON c.oid = a.attrelid
        JOIN pg_namespace n ON n.oid = c.relnamespace AND n.nspname = 'public'
        LEFT JOIN pg_attrdef d ON d.adrelid = a.attrelid AND d.adnum = a.attnum
       WHERE a.attname = 'tenant_id'
         AND a.attnum > 0
         AND NOT a.attisdropped
         AND c.relname = ANY(${sql.raw(`ARRAY[${TABLES.map((t) => `'${t}'`).join(',')}]`)})
    `);
    expect(columns.rows.map((row) => row.table_name).sort()).toEqual([...TABLES].sort());
    for (const row of columns.rows) {
      expect(row.not_null, row.table_name).toBe(true);
      expect(row.column_default, row.table_name).toContain(WINGS_TENANT_ID);
    }

    const foreignKeys = await db.execute<{ table_name: string }>(sql`
      SELECT conrelid::regclass::text AS table_name
        FROM pg_constraint
       WHERE contype = 'f'
         AND confrelid = 'tenants'::regclass
         AND conname LIKE '%tenant_id_tenants_id_fk'
    `);
    expect(
      foreignKeys.rows
        .map((row) => row.table_name)
        .filter((name) => (TABLES as readonly string[]).includes(name))
        .sort(),
    ).toEqual([...TABLES].sort());
  });

  it('stores the parent tenant and lets a meeting be read by company alone', async () => {
    const [other] = await db
      .insert(tenants)
      .values({ name: 'Outra Empresa', slug: 'outra-empresa' })
      .returning({ id: tenants.id });
    const owner = await createEmployee(db);
    const [lead] = await db
      .insert(leads)
      .values({ tenantId: other!.id, source: 'manual' })
      .returning({ id: leads.id });
    const [meeting] = await db
      .insert(crmMeetings)
      .values({
        tenantId: other!.id,
        leadId: lead!.id,
        ownerEmployeeId: owner.id,
        title: 'Reunião de teste',
        startsAt: new Date('2026-11-10T12:00:00Z'),
        endsAt: new Date('2026-11-10T13:00:00Z'),
      })
      .returning({ id: crmMeetings.id, tenantId: crmMeetings.tenantId });

    const ofOther = await db
      .select({ id: crmMeetings.id })
      .from(crmMeetings)
      .where(eq(crmMeetings.tenantId, other!.id));
    expect(ofOther.map((row) => row.id)).toEqual([meeting!.id]);

    const [defaulted] = await db
      .insert(crmMeetings)
      .values({
        leadId: lead!.id,
        ownerEmployeeId: owner.id,
        title: 'Reunião sem empresa',
        startsAt: new Date('2026-11-11T12:00:00Z'),
        endsAt: new Date('2026-11-11T13:00:00Z'),
      })
      .returning({ tenantId: crmMeetings.tenantId });
    expect(defaulted!.tenantId).toBe(WINGS_TENANT_ID);
  });
});
