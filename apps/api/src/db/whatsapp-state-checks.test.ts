import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Database } from './client.js';
import { waCalls, waContacts, waConversations, waMessages } from './schema/index.js';
import { createTestDatabase, type TestDatabase } from '../test/db.js';

/**
 * The WhatsApp state columns used to accept any text, so a typo took a
 * conversation out of the queue with no error. Migration 0120 pins the values
 * the code writes; these tests insert the wrong ones and expect the database
 * to refuse them.
 */
let harness: TestDatabase;
let db: Database;
let contactId: string;
let conversationId: string;

beforeAll(async () => {
  harness = await createTestDatabase();
  db = harness.db;
  const [contact] = await db
    .insert(waContacts)
    .values({ phone: '5511999990000' })
    .returning({ id: waContacts.id });
  contactId = contact!.id;
  const [conversation] = await db
    .insert(waConversations)
    .values({ contactId })
    .returning({ id: waConversations.id });
  conversationId = conversation!.id;
});

afterAll(async () => {
  await harness.drop();
});

async function freshContact(): Promise<string> {
  const [contact] = await db
    .insert(waContacts)
    .values({
      phone: `5511${Math.floor(Math.random() * 1e9)
        .toString()
        .padStart(9, '0')}`,
    })
    .returning({ id: waContacts.id });
  return contact!.id;
}

describe('WhatsApp state checks', () => {
  it('accepts the values the code writes', async () => {
    await expect(
      db.insert(waMessages).values({
        conversationId,
        contactId,
        direction: 'out',
        author: 'sofia',
        kind: 'text',
        status: 'sent',
      }),
    ).resolves.toBeDefined();
    await expect(
      db.insert(waCalls).values({ contactId, direction: 'in', status: 'ringing' }),
    ).resolves.toBeDefined();
  });

  it('refuses a conversation status outside open/closed', async () => {
    await expect(
      db.insert(waConversations).values({ contactId: await freshContact(), status: 'Encerrada' }),
    ).rejects.toThrow();
  });

  it('refuses an attendance outside the Sofia states', async () => {
    await expect(
      db
        .insert(waConversations)
        .values({ contactId: await freshContact(), attendance: 'encerrada ' }),
    ).rejects.toThrow();
  });

  it('refuses a message direction, author or status outside the contract', async () => {
    const base = { conversationId, contactId, kind: 'text' as const };
    await expect(
      db.insert(waMessages).values({ ...base, direction: 'entrada', author: 'sofia' }),
    ).rejects.toThrow();
    await expect(
      db.insert(waMessages).values({ ...base, direction: 'in', author: 'humano' }),
    ).rejects.toThrow();
    await expect(
      db.insert(waMessages).values({ ...base, direction: 'in', author: 'sofia', status: 'lida' }),
    ).rejects.toThrow();
  });

  it('refuses a call status outside the contract', async () => {
    await expect(
      db.insert(waCalls).values({ contactId, direction: 'in', status: 'encerrada' }),
    ).rejects.toThrow();
  });
});
