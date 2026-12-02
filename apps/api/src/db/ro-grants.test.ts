import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createTestDatabase, type TestDatabase } from '../test/db.js';

/**
 * The staging read-only role (wings_ro) used to read the whole client record,
 * including the partners' CPF/RG and the contract values (0037). Migration
 * 0117 takes the personal and financial tables back; the company row and the
 * business tables stay. The role does not exist when the test database is
 * migrated, so the test creates it, grants the old access and runs 0117.
 */
const REVOKED = [
  'client_partners',
  'client_contacts',
  'client_contracts',
  'client_signatures',
  'client_witnesses',
];
const KEPT = ['clients', 'client_business', 'client_franchise_plans'];

let harness: TestDatabase;

beforeAll(async () => {
  harness = await createTestDatabase();
  // Roles are cluster-wide: a previous run may have left it behind.
  await harness.db.execute(
    sql`do $$ begin if not exists (select 1 from pg_roles where rolname = 'wings_ro') then create role wings_ro nologin; end if; end $$`,
  );
  for (const table of [...REVOKED, ...KEPT]) {
    await harness.db.execute(sql.raw(`grant select on "${table}" to wings_ro`));
  }
  const migration = readFileSync(
    resolve(import.meta.dirname, '../../migrations/0117_ro_client_pii_revoke.sql'),
    'utf8',
  );
  await harness.db.execute(sql.raw(migration));
});

afterAll(async () => {
  await harness.drop();
});

async function canRead(table: string): Promise<boolean> {
  const { rows } = await harness.db.execute<{ ok: boolean }>(
    sql`select has_table_privilege('wings_ro', ${table}, 'SELECT') as ok`,
  );
  return rows[0]!.ok;
}

describe('what the staging read-only role can see of a client', () => {
  it('no longer reads the partners, contacts, contracts, signatures or witnesses', async () => {
    for (const table of REVOKED) expect([table, await canRead(table)]).toEqual([table, false]);
  });

  it('still reads the company row and the business tables', async () => {
    for (const table of KEPT) expect([table, await canRead(table)]).toEqual([table, true]);
  });
});
