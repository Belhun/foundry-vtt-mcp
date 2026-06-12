/**
 * Browser-safe item archive types for the Foundry module.
 * Foundry loads plain tsc output; @foundry-mcp/shared cannot be resolved at runtime.
 * Keep runtime constants in sync with shared/src/item-archive.ts.
 */
import type { DeleteArchiveSettings, ItemArchiveSnapshot } from '@foundry-mcp/shared';

export type { DeleteArchiveSettings, ItemArchiveSnapshot };

export const ARCHIVE_SCHEMA_VERSION = 1 as const;
export const DEFAULT_DELETE_ARCHIVE_RETENTION_DAYS = 14 as const;
export const DEFAULT_DELETE_ARCHIVE_MAX_MB = 1024 as const;
export const DEFAULT_DELETE_ARCHIVE_ENABLED = true as const;
