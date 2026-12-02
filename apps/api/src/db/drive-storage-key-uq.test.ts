import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createTestDatabase, type TestDatabase } from '../test/db.js';
import { createEmployee } from '../test/factories.js';
import type { Database } from './client.js';
import { driveFiles, driveFolders, driveUploads } from './schema/index.js';

/**
 * Nothing stopped two Drive rows from naming the same object (029-A04). The
 * trash purge deletes an object by its storage key without asking who else
 * uses it, so the second row would lose its bytes (or show someone else's).
 */
let harness: TestDatabase;
let db: Database;
let folderId: string;
let ownerId: string;

beforeAll(async () => {
  harness = await createTestDatabase();
  db = harness.db;
  const owner = await createEmployee(db);
  ownerId = owner.id;
  const [folder] = await db
    .insert(driveFolders)
    .values({ name: 'Pasta de Teste', path: 'Pasta de Teste', department: 'comercial' })
    .returning({ id: driveFolders.id });
  folderId = folder!.id;
}, 60_000);

afterAll(async () => {
  await harness?.drop();
});

const file = (storageKey: string) => ({
  folderId,
  name: 'arquivo.pdf',
  mimeType: 'application/pdf',
  byteSize: 10,
  storageKey,
  ownerId,
});

const upload = (storageKey: string) => ({
  folderId,
  name: 'envio.pdf',
  mimeType: 'application/pdf',
  byteSize: 10,
  storageKey,
  requestedBy: ownerId,
  expiresAt: new Date('2026-12-31T12:00:00Z'),
});

describe('one storage object, one row (029-A04)', () => {
  it('refuses a second file row on the same storage key', async () => {
    await db.insert(driveFiles).values(file('drive/2026-12/shared-file'));
    await expect(
      db.insert(driveFiles).values({ ...file('drive/2026-12/shared-file'), name: 'outro.pdf' }),
    ).rejects.toMatchObject({
      cause: expect.objectContaining({ constraint: 'drive_files_storage_key_uq' }),
    });
  });

  it('refuses a second upload row on the same storage key', async () => {
    await db.insert(driveUploads).values(upload('drive/2026-12/shared-upload'));
    await expect(
      db.insert(driveUploads).values({ ...upload('drive/2026-12/shared-upload'), name: 'b.pdf' }),
    ).rejects.toMatchObject({
      cause: expect.objectContaining({ constraint: 'drive_uploads_storage_key_uq' }),
    });
  });

  it('keeps the upload and the file it became on the same key — one row in each table', async () => {
    await expect(
      db.insert(driveUploads).values(upload('drive/2026-12/shared-file')),
    ).resolves.toBeDefined();
  });
});
