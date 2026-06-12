import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ARCHIVE_SCHEMA_VERSION, type ItemArchiveSnapshot } from '@foundry-mcp/shared';

const { saveAll, list, get, purge } = vi.hoisted(() => ({
  saveAll: vi.fn(),
  list: vi.fn(),
  get: vi.fn(),
  purge: vi.fn(),
}));

vi.mock('../item-archive/index.js', async () => {
  const actual = await vi.importActual<typeof import('../item-archive/index.js')>(
    '../item-archive/index.js'
  );
  return {
    ...actual,
    itemArchiveStore: {
      saveAll,
      list,
      get,
      purge,
    },
  };
});

import { CharacterTools } from './character.js';
import type { FoundryClient } from '../foundry-client.js';
import type { Logger } from '../logger.js';

const worldId = 'world-archive-test';
const deletedBy = 'gm-user-1';

function createSnapshot(originalId: string, name: string): ItemArchiveSnapshot {
  return {
    schemaVersion: ARCHIVE_SCHEMA_VERSION,
    capturedAt: '2026-06-11T10:00:00.000Z',
    originalId,
    meta: { name, type: 'spell' },
    document: { _id: originalId, name, type: 'spell', img: 'icons/magic.svg' },
  };
}

function createTools(queryImpl: FoundryClient['query']): CharacterTools {
  const foundryClient = { query: queryImpl } as FoundryClient;
  const logger = {
    child: () => ({
      info: vi.fn(),
      debug: vi.fn(),
      error: vi.fn(),
      warn: vi.fn(),
    }),
  } as unknown as Logger;

  return new CharacterTools({ foundryClient, logger });
}

describe('CharacterTools delete archive orchestration', () => {
  beforeEach(() => {
    saveAll.mockReset();
    list.mockReset();
    get.mockReset();
    purge.mockReset();
  });

  it('captures, archives, then deletes when archive is enabled', async () => {
    const snapshots = [createSnapshot('spell-1', 'Borrowed Knowledge')];
    saveAll.mockResolvedValue({ archiveIds: ['archive-abc'] });

    const query = vi.fn(async (method: string) => {
      if (method === 'foundry-mcp-bridge.captureWorldItemSnapshots') {
        return { snapshots };
      }
      if (method === 'foundry-mcp-bridge.getDeleteArchiveSettings') {
        return {
          deleteArchiveEnabled: true,
          deleteArchiveRetentionDays: 14,
          deleteArchiveMaxMb: 1024,
        };
      }
      if (method === 'foundry-mcp-bridge.getWorldInfo') {
        return { id: worldId };
      }
      if (method === 'foundry-mcp-bridge.ping') {
        return { userId: deletedBy };
      }
      if (method === 'foundry-mcp-bridge.deleteWorldItems') {
        return { deleted: [{ id: 'spell-1', name: 'Borrowed Knowledge', type: 'spell' }] };
      }
      throw new Error(`Unexpected query: ${method}`);
    });

    const tools = createTools(query);
    const result = await tools.handleDeleteWorldItems({ ids: ['spell-1'] });

    expect(query).toHaveBeenCalledWith('foundry-mcp-bridge.captureWorldItemSnapshots', {
      ids: ['spell-1'],
    });
    expect(saveAll).toHaveBeenCalledWith(worldId, snapshots, expect.any(Object), deletedBy);
    expect(query).toHaveBeenCalledWith('foundry-mcp-bridge.deleteWorldItems', { ids: ['spell-1'] });
    expect(result.deleted).toHaveLength(1);
    expect(result.archived).toEqual([
      { archiveId: 'archive-abc', originalId: 'spell-1', name: 'Borrowed Knowledge' },
    ]);
  });

  it('skips archive save when delete archive is disabled', async () => {
    const snapshots = [createSnapshot('spell-2', 'Guidance')];

    const query = vi.fn(async (method: string) => {
      if (method === 'foundry-mcp-bridge.captureWorldItemSnapshots') {
        return { snapshots };
      }
      if (method === 'foundry-mcp-bridge.getDeleteArchiveSettings') {
        return {
          deleteArchiveEnabled: false,
          deleteArchiveRetentionDays: 14,
          deleteArchiveMaxMb: 1024,
        };
      }
      if (method === 'foundry-mcp-bridge.deleteWorldItems') {
        return { deleted: [{ id: 'spell-2', name: 'Guidance', type: 'spell' }] };
      }
      throw new Error(`Unexpected query: ${method}`);
    });

    const tools = createTools(query);
    const result = await tools.handleDeleteWorldItems({ ids: ['spell-2'] });

    expect(saveAll).not.toHaveBeenCalled();
    expect(query).toHaveBeenCalledWith('foundry-mcp-bridge.deleteWorldItems', { ids: ['spell-2'] });
    expect(result.deleted).toHaveLength(1);
    expect(result.archived).toEqual([]);
  });

  it('rejects bulk folder delete without confirm', async () => {
    const snapshots = Array.from({ length: 11 }, (_, index) =>
      createSnapshot(`spell-${index}`, `Spell ${index}`)
    );

    const query = vi.fn(async (method: string) => {
      if (method === 'foundry-mcp-bridge.captureWorldItemSnapshots') {
        return { snapshots };
      }
      throw new Error(`Unexpected query: ${method}`);
    });

    const tools = createTools(query);

    await expect(tools.handleDeleteWorldItems({ folder: 'MCP Spells' })).rejects.toThrow(
      /confirm: true/
    );
    expect(saveAll).not.toHaveBeenCalled();
    expect(query).not.toHaveBeenCalledWith(
      'foundry-mcp-bridge.deleteWorldItems',
      expect.anything()
    );
  });
});
