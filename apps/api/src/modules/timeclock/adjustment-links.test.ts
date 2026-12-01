import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Database } from '../../db/client.js';
import { timeAdjustments, timeEntries } from '../../db/schema/index.js';
import { createTestDatabase, type TestDatabase } from '../../test/db.js';
import { createEmployee } from '../../test/factories.js';

/**
 * A correction request must point at a real entry of the same person, and two
 * pending corrections for one entry must not exist: approving both would
 * credit the same correction twice. Migration 0121 adds the foreign keys and
 * the partial unique index.
 */
let harness: TestDatabase;
let db: Database;
let employeeId: string;

beforeAll(async () => {
  harness = await createTestDatabase();
  db = harness.db;
  employeeId = (await createEmployee(db)).id;
});

afterAll(async () => {
  await harness.drop();
});

async function newEntry() {
  const [entry] = await db
    .insert(timeEntries)
    .values({
      employeeId,
      occurredAt: new Date('2026-09-15T12:00:00.000Z'),
      kind: 'clock_in',
      source: 'login',
    })
    .returning({ id: timeEntries.id });
  return entry!.id;
}

function adjustment(relatedEntryId: bigint | null) {
  return {
    employeeId,
    relatedEntryId,
    requestedBy: employeeId,
    reason: 'Esqueci de bater o ponto',
    proposedOccurredAt: new Date('2026-09-15T12:00:00.000Z'),
    proposedKind: 'clock_in' as const,
  };
}

describe('time clock adjustments are tied to their entry', () => {
  it('accepts a correction for a real entry', async () => {
    const entryId = await newEntry();
    await expect(
      db.insert(timeAdjustments).values(adjustment(entryId)),
    ).resolves.toBeDefined();
  });

  it('refuses a correction for an entry that does not exist', async () => {
    await expect(
      db.insert(timeAdjustments).values(adjustment(9_999_999n)),
    ).rejects.toThrow();
  });

  it('refuses a second pending correction for the same entry', async () => {
    const entryId = await newEntry();
    await db.insert(timeAdjustments).values(adjustment(entryId));
    await expect(
      db.insert(timeAdjustments).values(adjustment(entryId)),
    ).rejects.toThrow();
  });

  it('refuses a time entry that points at an adjustment that does not exist', async () => {
    await expect(
      db.insert(timeEntries).values({
        employeeId,
        occurredAt: new Date('2026-09-15T13:00:00.000Z'),
        kind: 'clock_out',
        source: 'manual_adjustment',
        adjustmentId: '00000000-0000-0000-0000-0000000000ff',
      }),
    ).rejects.toThrow();
  });
});
