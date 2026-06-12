import {
  DEFAULT_DELETE_ARCHIVE_ENABLED,
  DEFAULT_DELETE_ARCHIVE_MAX_MB,
  DEFAULT_DELETE_ARCHIVE_RETENTION_DAYS,
  type DeleteArchiveSettings,
  type ItemArchiveSnapshot,
} from '@foundry-mcp/shared';
import type { FoundryClient } from '../foundry-client.js';

export const DELETE_ARCHIVE_SETTINGS_QUERY = 'foundry-mcp-bridge.getDeleteArchiveSettings';

export const DEFAULT_DELETE_ARCHIVE_SETTINGS: DeleteArchiveSettings = {
  deleteArchiveEnabled: DEFAULT_DELETE_ARCHIVE_ENABLED,
  deleteArchiveRetentionDays: DEFAULT_DELETE_ARCHIVE_RETENTION_DAYS,
  deleteArchiveMaxMb: DEFAULT_DELETE_ARCHIVE_MAX_MB,
};

function normalizeDeleteArchiveSettings(value: unknown): DeleteArchiveSettings | null {
  if (!value || typeof value !== 'object') {
    return null;
  }

  const record = value as Record<string, unknown>;
  if (record.success === false || record.error) {
    return null;
  }

  if (typeof record.deleteArchiveEnabled !== 'boolean') {
    return null;
  }

  const retentionDays = Number(record.deleteArchiveRetentionDays);
  const maxMb = Number(record.deleteArchiveMaxMb);

  return {
    deleteArchiveEnabled: record.deleteArchiveEnabled,
    deleteArchiveRetentionDays:
      Number.isFinite(retentionDays) && retentionDays > 0
        ? retentionDays
        : DEFAULT_DELETE_ARCHIVE_SETTINGS.deleteArchiveRetentionDays,
    deleteArchiveMaxMb:
      Number.isFinite(maxMb) && maxMb > 0
        ? maxMb
        : DEFAULT_DELETE_ARCHIVE_SETTINGS.deleteArchiveMaxMb,
  };
}

export async function fetchDeleteArchiveSettings(
  foundryClient: Pick<FoundryClient, 'query'>
): Promise<DeleteArchiveSettings> {
  try {
    const result = await foundryClient.query(DELETE_ARCHIVE_SETTINGS_QUERY);
    return normalizeDeleteArchiveSettings(result) ?? { ...DEFAULT_DELETE_ARCHIVE_SETTINGS };
  } catch {
    return { ...DEFAULT_DELETE_ARCHIVE_SETTINGS };
  }
}

export const BULK_DELETE_CONFIRM_THRESHOLD = 10;

export function requiresBulkDeleteConfirm(
  folder: string | undefined,
  nameFilter: string | undefined,
  itemCount: number,
  confirm: boolean | undefined
): void {
  if (folder && !nameFilter && itemCount > BULK_DELETE_CONFIRM_THRESHOLD && !confirm) {
    throw new Error(
      `Deleting ${itemCount} items from folder "${folder}" requires confirm: true (bulk delete guard)`
    );
  }
}

export function buildArchivedEntries(
  archiveIds: string[],
  snapshots: ItemArchiveSnapshot[]
): Array<{ archiveId: string; originalId: string; name: string }> {
  return archiveIds.map((archiveId, index) => {
    const snapshot = snapshots[index];
    return {
      archiveId,
      originalId: snapshot.originalId,
      name: snapshot.meta.name,
    };
  });
}
