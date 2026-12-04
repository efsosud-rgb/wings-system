import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { isTrackingCode, siteFormSpecSchema, WINGS_CLIENT_ID } from '@wings/shared';
import { and, eq, inArray } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createTestDatabase, type TestDatabase } from '../test/db.js';
import {
  auditLog,
  clients,
  leadSourceRules,
  leadTrackingLinks,
  rolePermissions,
  roles,
} from './schema/index.js';
import { EXPANSION_LANDING_PAGES, FALE_COM_A_WINGS, seed } from './seed.js';

let harness: TestDatabase;

beforeAll(async () => {
  // The harness seeds once already, without a WhatsApp number.
  harness = await createTestDatabase();
}, 60_000);

afterAll(async () => {
  await harness?.drop();
});

const faleRules = () =>
  harness.db
    .select()
    .from(leadSourceRules)
    .where(
      and(
        eq(leadSourceRules.kind, 'landing_page'),
        eq(leadSourceRules.pattern, FALE_COM_A_WINGS.pattern),
      ),
    );
const wingsSiteLinks = () =>
  harness.db
    .select()
    .from(leadTrackingLinks)
    .where(
      and(eq(leadTrackingLinks.clientId, WINGS_CLIENT_ID), eq(leadTrackingLinks.channel, 'site')),
    );

describe('seed: "Fale com a Wings"', () => {
  it('makes one rule however many times it runs, with a spec the schema accepts', async () => {
    await seed(harness.db);
    await seed(harness.db);
    const rules = await faleRules();
    expect(rules).toHaveLength(1);
    expect(rules[0]).toMatchObject({
      clientId: WINGS_CLIENT_ID,
      pipeline: 'formatacao',
      active: true,
      siteFormEnabled: true,
      url: 'https://fale.wingscompany.com.br',
    });
    const spec = siteFormSpecSchema.parse(rules[0]?.siteFormSpec);
    expect(spec.requiredFields).toEqual(['qualifierAnswer']);
    expect(spec.qualifierValues?.map((entry) => [entry.value, entry.pipeline])).toEqual([
      ['formatacao', undefined],
      ['expansao', undefined],
      ['consultoria', undefined],
      ['nao-sei', undefined],
    ]);
  });

  it('keeps, word for word, the consent line the approved page shows (apps/landing, its form include)', async () => {
    const html = readFileSync(
      resolve(import.meta.dirname, '../../../landing/src/pages/fale-com-a-wings/form.html'),
      'utf8',
    );
    const label = /<label class="consent"[^>]*>([\s\S]*?)<\/label\s*>/.exec(html)?.[1] ?? '';
    const shown = label
      .replace(/<[^>]*>/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
    expect(shown).toBe(
      'Li a Política de Privacidade e autorizo a Wings a falar comigo por WhatsApp e e-mail sobre este pedido.',
    );
    expect(FALE_COM_A_WINGS.spec.consentText).toBe(shown);
    const [rule] = await faleRules();
    expect(siteFormSpecSchema.parse(rule?.siteFormSpec).consentText).toBe(shown);
  });

  it('never overwrites the rule a person changed', async () => {
    const [rule] = await faleRules();
    await harness.db
      .update(leadSourceRules)
      .set({ siteFormEnabled: false, pipeline: 'consultoria' })
      .where(eq(leadSourceRules.id, rule!.id));
    await seed(harness.db);
    const [after] = await faleRules();
    expect(after).toMatchObject({ siteFormEnabled: false, pipeline: 'consultoria' });
  });

  it('makes no WhatsApp link without the number, nor with one that is not a number', async () => {
    await seed(harness.db, { wingsWhatsappNumber: '' });
    await seed(harness.db, { wingsWhatsappNumber: '21999990000' });
    expect(await wingsSiteLinks()).toEqual([]);
  });

  it("makes Wings' Site link once for the number, and again only for a new number", async () => {
    await seed(harness.db, { wingsWhatsappNumber: '5521999990000' });
    await seed(harness.db, { wingsWhatsappNumber: '5521999990000' });
    const links = await wingsSiteLinks();
    expect(links).toHaveLength(1);
    expect(links[0]).toMatchObject({ phone: '5521999990000', createdBy: null });
    expect(isTrackingCode(links[0]!.code)).toBe(true);
    const audits = await harness.db
      .select()
      .from(auditLog)
      .where(eq(auditLog.entityId, links[0]!.id));
    expect(audits.map((row) => [row.action, row.metadata])).toEqual([
      ['lead_tracking_link.created', { clientId: WINGS_CLIENT_ID, channel: 'site', via: 'seed' }],
    ]);

    await seed(harness.db, { wingsWhatsappNumber: '5521988880000' });
    expect((await wingsSiteLinks()).map((link) => link.phone).sort()).toEqual([
      '5521988880000',
      '5521999990000',
    ]);
  });
});

describe('seed: a new Expansão page makes no RD deal until it is marked', () => {
  it('gives a page added without rdDealIntake the value false', async () => {
    // A page added without the flag is the case the old default got wrong: RD's
    // own automation may already make the deal, and a duplicate costs a lead.
    const added = { identifier: 'zz-nova-sem-marca', brand: 'Marca Nova' };
    EXPANSION_LANDING_PAGES.push(added);
    try {
      await seed(harness.db);
      const row = await harness.db.query.leadSourceRules.findFirst({
        where: eq(leadSourceRules.pattern, added.identifier),
      });
      expect(row?.rdDealIntake).toBe(false);
    } finally {
      EXPANSION_LANDING_PAGES.pop();
    }
  }, 30_000);

  it('keeps the eight pages that made deals before marked on', async () => {
    const on = EXPANSION_LANDING_PAGES.filter((page) => page.rdDealIntake === true);
    expect(on.map((page) => page.identifier).sort()).toEqual([
      'acai-da-fila',
      'calcadao-do-frango',
      'casal-do-churros',
      'ginteco',
      'grupo-forte-fenix',
      'lp-calcadao-do-frango',
      'lp-mister-russo',
      'rio-acai-gourmet',
    ]);
  });
});

describe('seed: two clients on one brand key stop the load', () => {
  it('refuses to choose between two clients that share a brand key', async () => {
    // Same key once the accent is dropped, but different names, so neither the
    // unique slug index nor the Drive folder path catches it: the seed's map
    // used to keep whichever client came last.
    const created = await harness.db
      .insert(clients)
      .values([
        { name: 'Ginteco', slug: 'zz-brand-key-a' },
        { name: 'Gintéco', slug: 'zz-brand-key-b' },
      ])
      .returning({ id: clients.id });
    try {
      await expect(seed(harness.db)).rejects.toThrow(
        /two clients share one brand key \(\S+, \S+\)/,
      );
    } finally {
      await harness.db.delete(clients).where(
        inArray(
          clients.id,
          created.map((row) => row.id),
        ),
      );
    }
  }, 30_000);
});

describe('seed: the permission matrix leaves an audit record', () => {
  const matrixAudits = () => harness.db.select().from(auditLog).where(eq(auditLog.entity, 'role'));

  it('records a permission taken out of the matrix before removing it, and a scope change', async () => {
    const role = await harness.db.query.roles.findFirst({
      where: eq(roles.key, 'vendedor_expansao'),
    });
    const roleId = role!.id;
    // A seed over a table that already matches the matrix records nothing, so
    // anything the next runs add below is about the change this test makes.
    await seed(harness.db);
    const baseline = (await matrixAudits()).length;

    // A grant made by hand in the database, outside the matrix.
    await harness.db.insert(rolePermissions).values({
      roleId,
      permissionKey: 'employees.deactivate',
      scope: 'all',
    });
    await seed(harness.db);
    const removed = (await matrixAudits()).slice(baseline);
    expect(removed.map((row) => row.action)).toEqual(['role_permission.removed']);
    expect(removed[0]).toMatchObject({
      entityId: roleId,
      metadata: {
        role: 'vendedor_expansao',
        permission: 'employees.deactivate',
        previousScope: 'all',
        via: 'seed',
      },
    });
    const left = await harness.db
      .select()
      .from(rolePermissions)
      .where(eq(rolePermissions.roleId, roleId));
    expect(left.some((row) => row.permissionKey === 'employees.deactivate')).toBe(false);

    // A scope widened by hand is recorded with both values.
    await harness.db
      .update(rolePermissions)
      .set({ scope: 'all' })
      .where(
        and(eq(rolePermissions.roleId, roleId), eq(rolePermissions.permissionKey, 'leads.read')),
      );
    const beforeWiden = (await matrixAudits()).length;
    await seed(harness.db);
    const scopeChanges = (await matrixAudits()).slice(beforeWiden);
    expect(scopeChanges.map((row) => row.action)).toEqual(['role_permission.scope_changed']);
    expect(scopeChanges[0]).toMatchObject({
      metadata: {
        role: 'vendedor_expansao',
        permission: 'leads.read',
        previousScope: 'all',
        scope: 'own',
      },
    });

    // A run over a table that already matches the matrix records nothing new.
    const after = (await matrixAudits()).length;
    await seed(harness.db);
    expect((await matrixAudits()).length).toBe(after);
  }, 30_000);
});
