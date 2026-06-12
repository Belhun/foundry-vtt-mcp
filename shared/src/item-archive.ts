/**
 * Types for MCP server-side item delete archives (snapshot storage on disk).
 * Shared between the Foundry module (capture/restore) and MCP server (store/retention).
 */

export const ARCHIVE_SCHEMA_VERSION = 1 as const;

export const DEFAULT_DELETE_ARCHIVE_RETENTION_DAYS = 14;
export const DEFAULT_DELETE_ARCHIVE_MAX_MB = 1024;
export const DEFAULT_DELETE_ARCHIVE_ENABLED = true;

export interface ItemArchiveSnapshotMeta {
  name: string;
  type: string;
  originalFolderId?: string | null;
  originalFolderName?: string | null;
  /** Set when the snapshot is written to the archive store (not at capture time). */
  deletedAt?: string;
  /** Foundry user id; set when the snapshot is archived. */
  deletedBy?: string;
}

/** Full-fidelity world item snapshot suitable for restore via Item.createDocuments. */
export interface ItemArchiveSnapshot {
  schemaVersion: typeof ARCHIVE_SCHEMA_VERSION;
  capturedAt: string;
  originalId: string;
  meta: ItemArchiveSnapshotMeta;
  /** Raw item document from toObject() after JSON-safe round-trip and runtime field stripping. */
  document: Record<string, unknown>;
}

export interface ItemArchiveIndexEntry {
  archiveId: string;
  originalId: string;
  name: string;
  type: string;
  deletedAt: string;
  deletedBy: string;
  byteSize: number;
  originalFolderId?: string | null;
  originalFolderName?: string | null;
}

export interface ItemArchiveIndex {
  schemaVersion?: typeof ARCHIVE_SCHEMA_VERSION;
  worldId?: string;
  updatedAt?: string;
  entries: ItemArchiveIndexEntry[];
}

/** World-scoped GM settings for delete archive retention (Foundry settings → MCP server). */
export interface DeleteArchiveSettings {
  deleteArchiveEnabled: boolean;
  deleteArchiveRetentionDays: number;
  deleteArchiveMaxMb: number;
}
