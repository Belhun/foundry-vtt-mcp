export {
  BULK_DELETE_CONFIRM_THRESHOLD,
  DEFAULT_DELETE_ARCHIVE_SETTINGS,
  DELETE_ARCHIVE_SETTINGS_QUERY,
  buildArchivedEntries,
  fetchDeleteArchiveSettings,
  requiresBulkDeleteConfirm,
} from './delete-helpers.js';

export { enforceArchiveRetentionOnConnect } from './lifecycle.js';

export {
  DEFAULT_MAX_ARCHIVE_MB,
  DEFAULT_RETENTION_DAYS,
  entriesOlderThan,
  retentionPolicyFromSettings,
  selectEntriesForManualPurge,
  selectEntriesForRetention,
  type RetentionPolicy,
} from './retention.js';

export {
  ItemArchiveStore,
  itemArchiveStore,
  type GetArchiveResult,
  type ItemArchiveGetOptions,
  type ItemArchiveListFilters,
  type ItemArchivePurgeOptions,
  type ItemArchiveStoreOptions,
  type PurgeResult,
  type SaveAllResult,
} from './store.js';
