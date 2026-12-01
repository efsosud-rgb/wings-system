import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Database } from '../../db/client.js';
import { adAccounts, adAlerts } from '../../db/schema/index.js';
import { createTestDatabase, type TestDatabase } from '../../test/db.js';

/**
 * "One open alert per condition" must hold for account alerts too, which have
 * no entity (`entity_external_id` null). In Postgres two nulls are different
 * keys, so the old index never stopped a second account alert; 0119 adds a
 * partial index for exactly that case.
 */
let harness: TestDatabase;
let db: Database;
let accountId: string;

beforeAll(async () => {
  harness = await createTestDatabase();
  db = harness.db;
  const [account] = await db
    .insert(adAccounts)
    .values({ platform: 'meta', externalId: 'act_alerts_index', name: 'Conta' })
    .returning({ id: adAccounts.id });
  accountId = account!.id;
});

afterAll(async () => {
  await harness.drop();
});

function accountAlert(overrides: Partial<typeof adAlerts.$inferInsert> = {}) {
  return {
    adAccountId: accountId,
    kind: 'budget_pacing' as const,
    severity: 'warning' as const,
    title: 'Orçamento',
    ...overrides,
  };
}

describe('the open-alert index', () => {
  it('refuses a second open account alert of the same kind', async () => {
    await db.insert(adAlerts).values(accountAlert());
    await expect(db.insert(adAlerts).values(accountAlert())).rejects.toThrow();
  });

  it('allows a new account alert once the first is resolved', async () => {
    await db
      .insert(adAlerts)
      .values(accountAlert({ kind: 'conversion_silence', resolvedAt: new Date() }));
    await expect(
      db.insert(adAlerts).values(accountAlert({ kind: 'conversion_silence' })),
    ).resolves.toBeDefined();
  });

  it('still refuses a second open alert for the same entity', async () => {
    const entity = { entityExternalId: 'ad_1' };
    await db.insert(adAlerts).values(accountAlert({ kind: 'ad_rejected', ...entity }));
    await expect(
      db.insert(adAlerts).values(accountAlert({ kind: 'ad_rejected', ...entity })),
    ).rejects.toThrow();
  });
});
