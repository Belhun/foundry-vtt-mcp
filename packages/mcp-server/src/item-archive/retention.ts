import {
  DEFAULT_DELETE_ARCHIVE_MAX_MB,
  DEFAULT_DELETE_ARCHIVE_RETENTION_DAYS,
  type DeleteArchiveSettings,
  type ItemArchiveIndexEntry,
} from '@foundry-mcp/shared';

export const DEFAULT_RETENTION_DAYS = DEFAULT_DELETE_ARCHIVE_RETENTION_DAYS;
export const DEFAULT_MAX_ARCHIVE_MB = DEFAULT_DELETE_ARCHIVE_MAX_MB;

export interface RetentionPolicy {
  retentionDays: number;
  maxArchiveMb: number;
}

export function retentionPolicyFromSettings(settings: DeleteArchiveSettings): RetentionPolicy {
  return {
    retentionDays: settings.deleteArchiveRetentionDays ?? DEFAULT_RETENTION_DAYS,
    maxArchiveMb: settings.deleteArchiveMaxMb ?? DEFAULT_MAX_ARCHIVE_MB,
  };
}

function parseDeletedAt(deletedAt: string): number {
  return Date.parse(deletedAt);
}

function sortByDeletedAtAsc(entries: ItemArchiveIndexEntry[]): ItemArchiveIndexEntry[] {
  return [...entries].sort((a, b) => parseDeletedAt(a.deletedAt) - parseDeletedAt(b.deletedAt));
}

/** Entries whose deletedAt is before the cutoff (exclusive). */
export function entriesOlderThan(
  entries: ItemArchiveIndexEntry[],
  cutoff: Date
): ItemArchiveIndexEntry[] {
  const cutoffMs = cutoff.getTime();
  return entries.filter(entry => parseDeletedAt(entry.deletedAt) < cutoffMs);
}

/**
 * Select archiveIds to purge: expired by age first, then oldest LRU until under byte cap.
 */
export function selectEntriesForRetention(
  entries: ItemArchiveIndexEntry[],
  policy: RetentionPolicy,
  now: Date = new Date()
): string[] {
  const toPurge = new Set<string>();
  const ageCutoff = new Date(now.getTime() - policy.retentionDays * 24 * 60 * 60 * 1000);

  for (const entry of entriesOlderThan(entries, ageCutoff)) {
    toPurge.add(entry.archiveId);
  }

  let remaining = entries.filter(entry => !toPurge.has(entry.archiveId));
  const maxBytes = policy.maxArchiveMb * 1024 * 1024;
  let totalBytes = remaining.reduce((sum, entry) => sum + entry.byteSize, 0);

  if (totalBytes > maxBytes) {
    for (const entry of sortByDeletedAtAsc(remaining)) {
      if (totalBytes <= maxBytes) {
        break;
      }
      toPurge.add(entry.archiveId);
      totalBytes -= entry.byteSize;
      remaining = remaining.filter(e => e.archiveId !== entry.archiveId);
    }
  }

  return [...toPurge];
}

/** Manual purge: entries older than olderThanDays (defaults to settings retention days). */
export function selectEntriesForManualPurge(
  entries: ItemArchiveIndexEntry[],
  olderThanDays: number,
  now: Date = new Date()
): string[] {
  const cutoff = new Date(now.getTime() - olderThanDays * 24 * 60 * 60 * 1000);
  return entriesOlderThan(entries, cutoff).map(entry => entry.archiveId);
}
