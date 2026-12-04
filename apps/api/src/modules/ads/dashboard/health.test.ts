import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Database } from '../../../db/client.js';
import { adAccounts, adAds, adCampaigns, adMetricsDaily } from '../../../db/schema/index.js';
import { createTestDatabase, type TestDatabase } from '../../../test/db.js';
import { accountHealth } from './health.js';
import { creatives } from './queries.js';
import type { Account } from './queries.js';

/**
 * "Saúde da conta" mixes every active account in one read. Counting a worn-out
 * creative by platform, instead of by account, made one Meta account's fatigue
 * answer for another's: the first account showed the second's problem.
 */

const NOW = new Date('2026-09-22T12:00:00.000Z'); // 09:00 in São Paulo
const FIRST_HALF = '2026-09-09';
const SECOND_HALF = '2026-09-22';

let harness: TestDatabase;
let db: Database;

beforeAll(async () => {
  harness = await createTestDatabase();
  db = harness.db;
}, 60_000);

afterAll(async () => {
  await harness?.drop();
});

async function insertAccount(name: string, externalId: string) {
  const [row] = await db
    .insert(adAccounts)
    .values({ platform: 'meta', externalId, name })
    .returning();
  if (!row) throw new Error('failed to insert account');
  return row;
}

async function insertAd(account: Account, externalId: string, name: string) {
  const [campaign] = await db
    .insert(adCampaigns)
    .values({
      adAccountId: account.id,
      externalId: `c-${externalId}`,
      name: `Campanha ${name}`,
      status: 'ACTIVE',
      budgetLevel: 'campaign',
      dailyBudgetCents: 1_000,
    })
    .returning({ id: adCampaigns.id });
  const [ad] = await db
    .insert(adAds)
    .values({
      adAccountId: account.id,
      campaignId: campaign!.id,
      externalId,
      name,
      status: 'ACTIVE',
    })
    .returning({ id: adAds.id });
  return ad!;
}

/** A day of ad-level metrics; the CTR and frequency come from these sums. */
async function insertDay(
  account: Account,
  adId: string,
  externalId: string,
  day: string,
  impressions: number,
  clicks: number,
  reach: number,
) {
  await db.insert(adMetricsDaily).values({
    adAccountId: account.id,
    level: 'ad',
    entityExternalId: externalId,
    adId,
    day,
    impressions,
    clicks,
    reach,
  });
}

describe('accountHealth creative fatigue', () => {
  it('counts each account’s worn-out creatives only', async () => {
    const fatigued = await insertAccount('Conta com desgaste', 'act_990000000001');
    const healthy = await insertAccount('Conta saudável', 'act_990000000002');

    // CTR drops from 5% to 1% (an 80% fall) with frequency 2.0: worn out.
    const wornAd = await insertAd(fatigued, 'ad-fatigued', 'Criativo cansado');
    await insertDay(fatigued, wornAd.id, 'ad-fatigued', FIRST_HALF, 1_000, 50, 500);
    await insertDay(fatigued, wornAd.id, 'ad-fatigued', SECOND_HALF, 1_000, 10, 500);

    // Same frequency, steady CTR: not worn out.
    const steadyAd = await insertAd(healthy, 'ad-steady', 'Criativo estável');
    await insertDay(healthy, steadyAd.id, 'ad-steady', FIRST_HALF, 1_000, 20, 500);
    await insertDay(healthy, steadyAd.id, 'ad-steady', SECOND_HALF, 1_000, 20, 500);

    // The shared read labels each creative with its own account.
    const view = await creatives(db, 14, NOW);
    expect(
      view.creatives.find((creative) => creative.adExternalId === 'ad-fatigued'),
    ).toMatchObject({ adAccountId: fatigued.id });
    // Narrowed to one account, only that account's creatives come back.
    const onlyHealthy = await creatives(db, 14, NOW, [healthy.id]);
    expect(onlyHealthy.creatives.map((creative) => creative.adExternalId)).toEqual(['ad-steady']);

    const items = await accountHealth(db, [fatigued, healthy], new Map(), NOW);
    const stateOf = (account: Account) =>
      items.find(
        (item) =>
          item.key === 'creative_fatigue' &&
          item.platform === 'meta' &&
          item.detail.includes(account.name),
      );
    const fatiguedItem = items.find(
      (item) =>
        item.key === 'creative_fatigue' && item.detail.includes('1 criativo(s) com CTR em queda'),
    );
    expect(fatiguedItem?.state).toBe('attention');
    // The healthy account has no worn-out creative of its own. Before the fix
    // the other account's creative made this one say "attention" too.
    const healthyFatigue = items.filter((item) => item.key === 'creative_fatigue')[1];
    expect(healthyFatigue).toMatchObject({
      state: 'ok',
      detail: 'Nenhum criativo desgastado nos últimos 14 dias.',
    });
    expect(stateOf(healthy)).toBeUndefined();
  });

  it('names the account on every line, so two Meta accounts stay apart on the screen', async () => {
    const accounts = await db.query.adAccounts.findMany({ where: eq(adAccounts.platform, 'meta') });
    const items = await accountHealth(db, accounts, new Map(), NOW);
    const fatigue = items.filter((item) => item.key === 'creative_fatigue');
    // One row per account, each saying which one, and none repeated in the
    // list the screen keys rows by (account and question).
    expect(fatigue).toHaveLength(accounts.length);
    expect(fatigue.map((item) => item.adAccountId).sort()).toEqual(
      accounts.map((account) => account.id).sort(),
    );
    expect(fatigue.map((item) => item.accountName)).toContain('Conta saudável');
    for (const item of items) {
      expect(item.accountName).toBe(
        accounts.find((account) => account.id === item.adAccountId)?.name,
      );
    }
    const keys = items.map((item) => `${item.adAccountId}:${item.key}`);
    expect(new Set(keys).size).toBe(keys.length);
  });
});
