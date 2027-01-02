import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import type { Database } from '../../db/client.js';
import {
  adAccounts,
  adAds,
  adCampaigns,
  adMetricsBreakdownDaily,
  adMetricsDaily,
  adSets,
} from '../../db/schema/index.js';
import { createTestDatabase, type TestDatabase } from '../../test/db.js';

/**
 * The daily performance rows are the proof of spend (docs/ads): deleting the
 * campaign, ad set or ad they measure must never take them along. The foreign
 * keys are `on delete set null`, and `entity_external_id` keeps the link.
 */
let harness: TestDatabase;
let db: Database;

beforeAll(async () => {
  harness = await createTestDatabase();
  db = harness.db;
});

afterAll(async () => {
  await harness.drop();
});

async function fixture() {
  const [account] = await db
    .insert(adAccounts)
    .values({ platform: 'meta', externalId: `act_${crypto.randomUUID()}`, name: 'Conta' })
    .returning({ id: adAccounts.id });
  const [campaign] = await db
    .insert(adCampaigns)
    .values({ adAccountId: account!.id, externalId: `c_${crypto.randomUUID()}`, name: 'Campanha' })
    .returning({ id: adCampaigns.id });
  const [adSet] = await db
    .insert(adSets)
    .values({ campaignId: campaign!.id, externalId: `s_${crypto.randomUUID()}`, name: 'Conjunto' })
    .returning({ id: adSets.id });
  const [ad] = await db
    .insert(adAds)
    .values({
      adAccountId: account!.id,
      adSetId: adSet!.id,
      campaignId: campaign!.id,
      externalId: `a_${crypto.randomUUID()}`,
      name: 'Anúncio',
    })
    .returning({ id: adAds.id });
  const [metric] = await db
    .insert(adMetricsDaily)
    .values({
      adAccountId: account!.id,
      level: 'ad',
      entityExternalId: `a_${crypto.randomUUID()}`,
      campaignId: campaign!.id,
      adSetId: adSet!.id,
      adId: ad!.id,
      day: '2026-09-15',
      spendCents: 1234,
    })
    .returning({ id: adMetricsDaily.id });
  const [breakdown] = await db
    .insert(adMetricsBreakdownDaily)
    .values({
      adAccountId: account!.id,
      campaignId: campaign!.id,
      campaignExternalId: `c_${crypto.randomUUID()}`,
      day: '2026-09-15',
      kind: 'placement',
      key: 'feed',
      spendCents: 1234,
    })
    .returning({ id: adMetricsBreakdownDaily.id });
  return {
    accountId: account!.id,
    campaignId: campaign!.id,
    adSetId: adSet!.id,
    adId: ad!.id,
    metricId: metric!.id,
    breakdownId: breakdown!.id,
  };
}

describe('ad metrics survive the deletion of the entity they measure', () => {
  it('keeps the daily row when the ad set is deleted', async () => {
    const f = await fixture();
    await db.delete(adSets).where(eq(adSets.id, f.adSetId));

    const [row] = await db
      .select({ adSetId: adMetricsDaily.adSetId, spendCents: adMetricsDaily.spendCents })
      .from(adMetricsDaily)
      .where(eq(adMetricsDaily.id, f.metricId));
    expect(row).toEqual({ adSetId: null, spendCents: 1234 });
  });

  it('keeps the daily row when the ad is deleted', async () => {
    const f = await fixture();
    await db.delete(adAds).where(eq(adAds.id, f.adId));

    const [row] = await db
      .select({ adId: adMetricsDaily.adId, spendCents: adMetricsDaily.spendCents })
      .from(adMetricsDaily)
      .where(eq(adMetricsDaily.id, f.metricId));
    expect(row).toEqual({ adId: null, spendCents: 1234 });
  });

  it('keeps the ad when the ad set is deleted', async () => {
    const f = await fixture();
    await db.delete(adSets).where(eq(adSets.id, f.adSetId));

    const [ad] = await db
      .select({ adSetId: adAds.adSetId, campaignId: adAds.campaignId })
      .from(adAds)
      .where(eq(adAds.id, f.adId));
    expect(ad).toEqual({ adSetId: null, campaignId: f.campaignId });
  });

  it('refuses to delete a campaign that still has ad sets', async () => {
    const f = await fixture();
    await expect(db.delete(adCampaigns).where(eq(adCampaigns.id, f.campaignId))).rejects.toThrow();
  });

  it('keeps the daily and breakdown rows when the campaign is deleted', async () => {
    const f = await fixture();
    // The ad set goes first: the campaign keeps its ad sets (restrict, 0116).
    await db.delete(adSets).where(eq(adSets.id, f.adSetId));
    await db.delete(adCampaigns).where(eq(adCampaigns.id, f.campaignId));

    const [metric] = await db
      .select({ campaignId: adMetricsDaily.campaignId, spendCents: adMetricsDaily.spendCents })
      .from(adMetricsDaily)
      .where(eq(adMetricsDaily.id, f.metricId));
    expect(metric).toEqual({ campaignId: null, spendCents: 1234 });

    const [breakdown] = await db
      .select({
        campaignId: adMetricsBreakdownDaily.campaignId,
        spendCents: adMetricsBreakdownDaily.spendCents,
      })
      .from(adMetricsBreakdownDaily)
      .where(eq(adMetricsBreakdownDaily.id, f.breakdownId));
    expect(breakdown).toEqual({ campaignId: null, spendCents: 1234 });
  });
});
