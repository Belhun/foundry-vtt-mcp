import { describe, expect, it } from 'vitest';
import type { ItemArchiveIndexEntry } from '@foundry-mcp/shared';
import {
  entriesOlderThan,
  selectEntriesForManualPurge,
  selectEntriesForRetention,
} from './retention.js';

function entry(archiveId: string, deletedAt: string, byteSize: number): ItemArchiveIndexEntry {
  return {
    archiveId,
    originalId: `orig-${archiveId}`,
    name: `Item ${archiveId}`,
    type: 'spell',
    deletedAt,
    deletedBy: 'user-1',
    byteSize,
  };
}

describe('selectEntriesForRetention', () => {
  const now = new Date('2026-06-11T12:00:00.000Z');

  it('purges entries older than retention days', () => {
    const entries = [
      entry('old', '2026-05-20T12:00:00.000Z', 100),
      entry('fresh', '2026-06-10T12:00:00.000Z', 100),
    ];

    const purged = selectEntriesForRetention(
      entries,
      { retentionDays: 14, maxArchiveMb: 1024 },
      now
    );
    expect(purged).toEqual(['old']);
  });

  it('purges oldest entries when total bytes exceed maxArchiveMb', () => {
    const entries = [
      entry('a', '2026-06-01T12:00:00.000Z', 600 * 1024),
      entry('b', '2026-06-05T12:00:00.000Z', 600 * 1024),
    ];

    const purged = selectEntriesForRetention(entries, { retentionDays: 365, maxArchiveMb: 1 }, now);
    expect(purged).toEqual(['a']);
  });

  it('applies age purge before byte cap', () => {
    const entries = [
      entry('expired', '2026-05-01T12:00:00.000Z', 50),
      entry('big-old', '2026-06-01T12:00:00.000Z', 900 * 1024),
      entry('big-new', '2026-06-10T12:00:00.000Z', 900 * 1024),
    ];

    const purged = selectEntriesForRetention(entries, { retentionDays: 14, maxArchiveMb: 1 }, now);
    expect(purged).toContain('expired');
    expect(purged).toContain('big-old');
    expect(purged).not.toContain('big-new');
  });
});

describe('selectEntriesForManualPurge', () => {
  it('returns archiveIds older than the requested day threshold', () => {
    const now = new Date('2026-06-11T12:00:00.000Z');
    const entries = [
      entry('old', '2026-05-01T12:00:00.000Z', 10),
      entry('recent', '2026-06-10T12:00:00.000Z', 10),
    ];

    expect(selectEntriesForManualPurge(entries, 30, now)).toEqual(['old']);
  });
});

describe('entriesOlderThan', () => {
  it('uses exclusive cutoff comparison', () => {
    const cutoff = new Date('2026-06-01T00:00:00.000Z');
    const entries = [
      entry('before', '2026-05-31T23:59:59.000Z', 1),
      entry('on-cutoff', '2026-06-01T00:00:00.000Z', 1),
    ];

    expect(entriesOlderThan(entries, cutoff).map(e => e.archiveId)).toEqual(['before']);
  });
});
