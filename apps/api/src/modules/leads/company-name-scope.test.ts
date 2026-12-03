import { SESSION_COOKIE, WINGS_CLIENT_ID, type RoleKey } from '@wings/shared';
import { eq } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildApp } from '../../app.js';
import type { Database } from '../../db/client.js';
import { leads } from '../../db/schema/index.js';
import { loadEnv } from '../../env.js';
import { createTestDatabase, type TestDatabase } from '../../test/db.js';
import { createEmployee, TEST_CPF_KEY, TEST_INDEX_KEY } from '../../test/factories.js';
import { findOrCreateCompany } from './contacts.js';
import { upsertLead, type LoadedLead } from './service.js';

/**
 * A company is named by id or by name: both paths must hide a company of another seller's deal.
 * Typing the name of a company another team already uses answers the same `not_found` as the id
 * path (059-A01), and the transaction leaves the other team's row untouched.
 */

let harness: TestDatabase;
let db: Database;
let app: FastifyInstance;

type Session = { id: string; cookies: Record<string, string> };
let sellerA: Session;
let sellerB: Session;
let admin: Session;
let companyA: { id: string; name: string };
let companyB: { id: string; name: string };
let leadA: string;

const loginAs = async (role: RoleKey): Promise<Session> => {
  const employee = await createEmployee(db, { role, sector: 'comercial' });
  const login = await app.inject({
    method: 'POST',
    url: '/auth/login',
    payload: { email: employee.email, password: employee.password },
  });
  const token = login.cookies.find((c) => c.name === SESSION_COOKIE)?.value;
  if (!token) throw new Error('login failed in setup');
  return { id: employee.id, cookies: { [SESSION_COOKIE]: token } };
};

const call = (session: Session, method: 'GET' | 'POST' | 'PATCH', url: string, payload?: unknown) =>
  app.inject({ method, url, cookies: session.cookies, payload: payload as never });

/** A deal owned by `owner`, already tied to its own company by the arrival path. */
async function dealWithCompany(tag: string, owner: Session, phone: string) {
  const company = await findOrCreateCompany(db, { name: `Empresa ${tag}` }, null);
  const { lead } = await upsertLead(db, {
    source: 'site_form',
    name: `${tag} Negocio`,
    phone,
    clientId: WINGS_CLIENT_ID,
    clientMapped: false,
    pipeline: 'expansao',
    ownerEmployeeId: owner.id,
    distribute: false,
    skipResearch: true,
    company: { name: `Empresa ${tag}` },
    event: { kind: 'lead.received.site_form' },
  });
  return { lead, company: { id: company!.company.id, name: company!.company.name } };
}

beforeAll(async () => {
  harness = await createTestDatabase();
  db = harness.db;
  app = await buildApp({
    env: loadEnv({
      NODE_ENV: 'test',
      DATABASE_URL: harness.url,
      SESSION_SECRET: 'x'.repeat(48),
      CPF_ENCRYPTION_KEY: TEST_CPF_KEY,
      CPF_INDEX_KEY: TEST_INDEX_KEY,
      APP_BASE_URL: 'http://localhost:5173',
    }),
    db,
  });
  sellerA = await loginAs('vendedor_expansao');
  sellerB = await loginAs('vendedor_expansao');
  admin = await loginAs('admin_master');
  const mine = await dealWithCompany('Alfa', sellerA, '21999990001');
  companyA = mine.company;
  leadA = mine.lead.id;
  companyB = (await dealWithCompany('Beta', sellerB, '21999990002')).company;
}, 120_000);

afterAll(async () => {
  await app?.close();
  await harness?.drop();
});

describe("another team's company cannot be named, by id or by name", () => {
  it('a new contact or a deal naming the other company by name is refused, and the row is untouched', async () => {
    const contact = await call(sellerA, 'POST', '/crm/contacts', {
      name: 'Tentando por nome',
      email: 'por.nome@contato.test',
      companyName: companyB.name,
    });
    expect(contact.statusCode).toBe(400);
    expect(contact.body).not.toContain(companyB.id);
    expect(contact.body).not.toContain('Beta');

    const deal = await call(sellerA, 'PATCH', `/leads/${leadA}/deal`, {
      companyName: companyB.name,
    });
    expect(deal.statusCode).toBe(400);
    expect(deal.body).not.toContain(companyB.id);
    // The deal keeps its own company, never the other team's.
    const after = await call(sellerA, 'GET', `/leads/${leadA}`);
    expect(after.json<LoadedLead>().lead.company?.id).toBe(companyA.id);
    // The other team's company still exists, exactly as it was.
    const adminCompany = await call(admin, 'GET', `/crm/companies/${companyB.id}`);
    expect(adminCompany.statusCode).toBe(200);
    expect(adminCompany.json<{ company: { name: string } }>().company.name).toBe(companyB.name);
  });

  it("a seller's own company still works by name, on both routes", async () => {
    const contact = await call(sellerA, 'POST', '/crm/contacts', {
      name: 'Do meu time',
      email: 'do.meu.time@contato.test',
      companyName: companyA.name,
    });
    expect(contact.statusCode).toBe(201);
    const deal = await call(sellerA, 'PATCH', `/leads/${leadA}/deal`, {
      companyName: companyA.name,
    });
    expect(deal.statusCode).toBe(200);
  });

  it('creating a deal (Criar negociação / Negócio rápido) refuses the other company by name', async () => {
    const before = await call(admin, 'GET', `/crm/companies/${companyB.id}`);
    const created = await call(sellerA, 'POST', '/leads', {
      name: 'Negócio por nome',
      phone: '21999990003',
      companyName: companyB.name,
    });
    // The same answer an unknown name gets: nothing tells a seller the company exists elsewhere.
    expect(created.statusCode).toBe(400);
    expect(created.json<{ error: string }>().error).toBe('company_not_found');
    expect(created.body).not.toContain(companyB.id);
    expect(created.body).not.toContain('Beta');
    // Nothing was written: no new deal, and the other team's company is byte-for-byte as it was.
    expect(
      await db.query.leads.findFirst({ where: eq(leads.phone, '5521999990003') }),
    ).toBeUndefined();
    const after = await call(admin, 'GET', `/crm/companies/${companyB.id}`);
    expect(after.json()).toEqual(before.json());
  });

  it("creating a deal naming a company the seller's own leads already use still works", async () => {
    const created = await call(sellerA, 'POST', '/leads', {
      name: 'Negócio do meu time',
      phone: '21999990004',
      companyName: companyA.name,
    });
    expect(created.statusCode).toBe(201);
    expect(created.json<LoadedLead>().lead.company?.id).toBe(companyA.id);

    // An admin (every company) keeps naming any company, the other team's included.
    const byAdmin = await call(admin, 'POST', '/leads', {
      name: 'Negócio do Admin',
      phone: '21999990005',
      companyName: companyB.name,
    });
    expect(byAdmin.statusCode).toBe(201);
    expect(byAdmin.json<LoadedLead>().lead.company?.id).toBe(companyB.id);
  });

  it("a seller's spreadsheet naming the other team's company is skipped, with nothing written", async () => {
    const before = await call(admin, 'GET', `/crm/companies/${companyB.id}`);
    const run = await call(sellerA, 'POST', '/leads/import', {
      csv: `Nome;Telefone;Empresa\nImportado;21999990006;${companyB.name}`,
      mapping: { Nome: 'name', Telefone: 'phone', Empresa: 'company' },
      pipeline: 'expansao',
    });
    expect(run.statusCode).toBe(201);
    expect(run.json<{ created: number; errors: { message: string }[] }>()).toMatchObject({
      created: 0,
      errors: [{ message: 'Empresa não encontrada.' }],
    });
    expect(
      await db.query.leads.findFirst({ where: eq(leads.phone, '5521999990006') }),
    ).toBeUndefined();
    expect((await call(admin, 'GET', `/crm/companies/${companyB.id}`)).json()).toEqual(
      before.json(),
    );
  });
});
