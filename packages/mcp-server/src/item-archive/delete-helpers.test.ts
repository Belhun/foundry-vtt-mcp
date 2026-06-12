import { describe, expect, it } from 'vitest';
import { ARCHIVE_SCHEMA_VERSION, type ItemArchiveSnapshot } from '@foundry-mcp/shared';
import {
  BULK_DELETE_CONFIRM_THRESHOLD,
  buildArchivedEntries,
  requiresBulkDeleteConfirm,
} from './delete-helpers.js';

function createSnapshot(name: string, originalId: string): ItemArchiveSnapshot {
  return {
    schemaVersion: ARCHIVE_SCHEMA_VERSION,
    capturedAt: '2026-06-11T10:00:00.000Z',
    originalId,
    meta: { name, type: 'spell' },
    document: { _id: originalId, name, type: 'spell' },
  };
}

describe('requiresBulkDeleteConfirm', () => {
  it('requires confirm when deleting a large folder without nameFilter', () => {
    expect(() =>
      requiresBulkDeleteConfirm(
        'MCP Spells',
        undefined,
        BULK_DELETE_CONFIRM_THRESHOLD + 1,
        undefined
      )
    ).toThrow(/confirm: true/);
  });

  it('allows large folder delete when confirm is true', () => {
    expect(() =>
      requiresBulkDeleteConfirm('MCP Spells', undefined, BULK_DELETE_CONFIRM_THRESHOLD + 1, true)
    ).not.toThrow();
  });

  it('does not require confirm when nameFilter is set', () => {
    expect(() => requiresBulkDeleteConfirm('MCP Spells', 'borrowed', 50, undefined)).not.toThrow();
  });

  it('does not require confirm at or below threshold', () => {
    expect(() =>
      requiresBulkDeleteConfirm('MCP Spells', undefined, BULK_DELETE_CONFIRM_THRESHOLD, undefined)
    ).not.toThrow();
  });
});

describe('buildArchivedEntries', () => {
  it('maps archive ids to snapshot metadata', () => {
    const snapshots = [
      createSnapshot('Borrowed Knowledge', 'spell-1'),
      createSnapshot('Fireball', 'spell-2'),
    ];

    expect(buildArchivedEntries(['arch-1', 'arch-2'], snapshots)).toEqual([
      { archiveId: 'arch-1', originalId: 'spell-1', name: 'Borrowed Knowledge' },
      { archiveId: 'arch-2', originalId: 'spell-2', name: 'Fireball' },
    ]);
  });
});
