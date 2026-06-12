import * as fs from 'node:fs/promises';
import * as os from 'node:os';
import * as path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  ARCHIVE_SCHEMA_VERSION,
  type DeleteArchiveSettings,
  type ItemArchiveSnapshot,
} from '@foundry-mcp/shared';
import { ItemArchiveStore } from './store.js';

const defaultSettings: DeleteArchiveSettings = {
  deleteArchiveEnabled: true,
  deleteArchiveRetentionDays: 14,
  deleteArchiveMaxMb: 1024,
};

/** Keeps archives during multi-step save tests; retention is asserted in dedicated cases. */
const permissiveSettings: DeleteArchiveSettings = {
  deleteArchiveEnabled: true,
  deleteArchiveRetentionDays: 365,
  deleteArchiveMaxMb: 1024,
};

function createSnapshot(overrides: Partial<ItemArchiveSnapshot> = {}): ItemArchiveSnapshot {
  return {
    schemaVersion: ARCHIVE_SCHEMA_VERSION,
    capturedAt: '2026-06-11T10:00:00.000Z',
    originalId: 'spellBorrowedKnowledge01',
    meta: {
      name: 'Borrowed Knowledge',
      type: 'spell',
      originalFolderId: 'folderMcpSpells01',
      originalFolderName: 'MCP Spells',
    },
    document: {
      _id: 'spellBorrowedKnowledge01',
      name: 'Borrowed Knowledge',
      type: 'spell',
      img: 'icons/magic/light/orb-hand-green.webp',
      system: { level: 2 },
    },
    ...overrides,
  };
}

describe('ItemArchiveStore', () => {
  let tempRoot: string;
  let store: ItemArchiveStore;
  const worldId = 'world-test-01';

  beforeEach(async () => {
    tempRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'item-archive-test-'));
    store = new ItemArchiveStore({ baseDir: tempRoot });
  });

  afterEach(async () => {
    await fs.rm(tempRoot, { recursive: true, force: true });
    vi.useRealTimers();
  });

  it('saveAll writes index and per-item JSON under the world directory', async () => {
    const { archiveIds } = await store.saveAll(
      worldId,
      [createSnapshot()],
      defaultSettings,
      'foundry-user-42'
    );

    expect(archiveIds).toHaveLength(1);

    const worldDir = store.getWorldDir(worldId);
    const indexRaw = await fs.readFile(path.join(worldDir, 'index.json'), 'utf8');
    const index = JSON.parse(indexRaw);

    expect(index.worldId).toBe(worldId);
    expect(index.entries).toHaveLength(1);
    expect(index.entries[0]).toMatchObject({
      archiveId: archiveIds[0],
      originalId: 'spellBorrowedKnowledge01',
      name: 'Borrowed Knowledge',
      type: 'spell',
      deletedBy: 'foundry-user-42',
      originalFolderId: 'folderMcpSpells01',
      originalFolderName: 'MCP Spells',
    });
    expect(index.entries[0].byteSize).toBeGreaterThan(0);

    const itemRaw = await fs.readFile(
      path.join(worldDir, 'items', `${archiveIds[0]}.json`),
      'utf8'
    );
    const snapshot = JSON.parse(itemRaw);
    expect(snapshot.meta.deletedAt).toBe(index.entries[0].deletedAt);
    expect(snapshot.meta.deletedBy).toBe('foundry-user-42');
    expect(snapshot.document.img).toBe('icons/magic/light/orb-hand-green.webp');
  });

  it('list filters by name, type, and deletedSince', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-06-11T12:00:00.000Z'));

    await store.saveAll(
      worldId,
      [
        createSnapshot({
          originalId: 'spell-a',
          meta: { name: 'Borrowed Knowledge', type: 'spell' },
        }),
      ],
      defaultSettings,
      'user-1'
    );

    vi.setSystemTime(new Date('2026-06-12T12:00:00.000Z'));

    await store.saveAll(
      worldId,
      [
        createSnapshot({
          originalId: 'weapon-b',
          meta: { name: 'Longsword', type: 'weapon' },
          document: { _id: 'weapon-b', name: 'Longsword', type: 'weapon' },
        }),
      ],
      defaultSettings,
      'user-1'
    );

    const byName = await store.list(worldId, { nameFilter: 'borrowed' });
    expect(byName).toHaveLength(1);
    expect(byName[0]?.name).toBe('Borrowed Knowledge');

    const byType = await store.list(worldId, { type: 'weapon' });
    expect(byType).toHaveLength(1);
    expect(byType[0]?.type).toBe('weapon');

    const since = await store.list(worldId, { deletedSince: '2026-06-12T00:00:00.000Z' });
    expect(since).toHaveLength(1);
    expect(since[0]?.name).toBe('Longsword');
  });

  it('get returns index entry and optional full snapshot document', async () => {
    const { archiveIds } = await store.saveAll(
      worldId,
      [createSnapshot()],
      defaultSettings,
      'user-1'
    );
    const archiveId = archiveIds[0]!;

    const withoutDoc = await store.get(worldId, archiveId);
    expect(withoutDoc?.entry.archiveId).toBe(archiveId);
    expect(withoutDoc?.snapshot).toBeUndefined();

    const withDoc = await store.get(worldId, archiveId, { includeDocument: true });
    expect(withDoc?.snapshot?.document.name).toBe('Borrowed Knowledge');
  });

  it('purge removes entries older than olderThanDays', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-05-01T12:00:00.000Z'));
    const { archiveIds: oldIds } = await store.saveAll(
      worldId,
      [createSnapshot({ originalId: 'old-item' })],
      permissiveSettings,
      'user-1'
    );

    vi.setSystemTime(new Date('2026-06-11T12:00:00.000Z'));
    await store.saveAll(
      worldId,
      [createSnapshot({ originalId: 'new-item' })],
      permissiveSettings,
      'user-1'
    );

    const result = await store.purge(worldId, defaultSettings, { olderThanDays: 30 });
    expect(result.purgedCount).toBe(1);
    expect(result.purgedArchiveIds).toEqual(oldIds);

    const remaining = await store.list(worldId);
    expect(remaining).toHaveLength(1);
    expect(remaining[0]?.originalId).toBe('new-item');
    await expect(
      fs.access(store.getWorldDir(worldId) + `/items/${oldIds[0]}.json`)
    ).rejects.toThrow();
  });

  it('enforceRetention purges expired and over-cap entries', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-05-01T12:00:00.000Z'));
    await store.saveAll(
      worldId,
      [createSnapshot({ originalId: 'expired-item' })],
      permissiveSettings,
      'user-1'
    );

    vi.setSystemTime(new Date('2026-06-10T12:00:00.000Z'));
    const bigDoc = 'x'.repeat(700 * 1024);
    await store.saveAll(
      worldId,
      [
        createSnapshot({
          originalId: 'big-a',
          document: { _id: 'big-a', name: 'Big A', type: 'spell', payload: bigDoc },
        }),
      ],
      permissiveSettings,
      'user-1'
    );

    vi.setSystemTime(new Date('2026-06-11T12:00:00.000Z'));
    await store.saveAll(
      worldId,
      [
        createSnapshot({
          originalId: 'big-b',
          document: { _id: 'big-b', name: 'Big B', type: 'spell', payload: bigDoc },
        }),
      ],
      permissiveSettings,
      'user-1'
    );

    const result = await store.enforceRetention(worldId, {
      ...defaultSettings,
      deleteArchiveRetentionDays: 14,
      deleteArchiveMaxMb: 1,
    });

    expect(result.purgedCount).toBeGreaterThanOrEqual(2);
    const remaining = await store.list(worldId);
    expect(remaining.length).toBeLessThanOrEqual(1);
  });
});
