import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createTestDatabase, type TestDatabase } from '../test/db.js';
import type { Database } from './client.js';
import { clientProjectStatusHistory, clientProjects, clients } from './schema/index.js';

/**
 * The project status history is append-only ("who, when and why"), but the
 * foreign key deleted it with the project (029-A03). The author was already
 * protected by restrict; the trail itself now is too.
 */
let harness: TestDatabase;
let db: Database;

beforeAll(async () => {
  harness = await createTestDatabase();
  db = harness.db;
}, 60_000);

afterAll(async () => {
  await harness?.drop();
});

let n = 0;
async function projectWithHistory() {
  const [client] = await db
    .insert(clients)
    .values({ name: 'Cliente de Teste', slug: `cliente-teste-${(n += 1)}` })
    .returning({ id: clients.id });
  const [project] = await db
    .insert(clientProjects)
    .values({ clientId: client!.id })
    .returning({ id: clientProjects.id });
  await db.insert(clientProjectStatusHistory).values({
    projectId: project!.id,
    fromStatus: 'em_andamento',
    toStatus: 'cancelado',
    reason: 'Pedido do cliente',
  });
  return project!.id;
}

describe('the project history survives the project (029-A03)', () => {
  it('refuses to delete a project that has status history', async () => {
    const projectId = await projectWithHistory();
    await expect(
      db.delete(clientProjects).where(eq(clientProjects.id, projectId)),
    ).rejects.toMatchObject({
      cause: expect.objectContaining({
        constraint: 'client_project_status_history_project_id_client_projects_id_fk',
      }),
    });
    const history = await db
      .select({ id: clientProjectStatusHistory.id })
      .from(clientProjectStatusHistory)
      .where(eq(clientProjectStatusHistory.projectId, projectId));
    expect(history).toHaveLength(1);
  });

  it('still deletes a project that never had a status change', async () => {
    const [client] = await db
      .insert(clients)
      .values({ name: 'Cliente sem História', slug: 'cliente-sem-historia' })
      .returning({ id: clients.id });
    const [project] = await db
      .insert(clientProjects)
      .values({ clientId: client!.id })
      .returning({ id: clientProjects.id });
    await expect(
      db.delete(clientProjects).where(eq(clientProjects.id, project!.id)),
    ).resolves.toBeDefined();
  });
});
