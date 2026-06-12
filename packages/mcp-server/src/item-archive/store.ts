import { randomUUID } from 'node:crypto';
import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import type {
  DeleteArchiveSettings,
  ItemArchiveIndex,
  ItemArchiveIndexEntry,
  ItemArchiveSnapshot,
} from '@foundry-mcp/shared';
import { ARCHIVE_SCHEMA_VERSION } from '@foundry-mcp/shared';
import { getAppDataDir } from '../utils/platform.js';
import {
  retentionPolicyFromSettings,
  selectEntriesForManualPurge,
  selectEntriesForRetention,
} from './retention.js';

export interface ItemArchiveStoreOptions {
  /** Override archive root (for tests). */
  baseDir?: string;
}

export interface ItemArchiveListFilters {
  nameFilter?: string;
  type?: string;
  /** ISO timestamp; returns entries deleted at or after this time. */
  deletedSince?: string;
}

export interface ItemArchiveGetOptions {
  includeDocument?: boolean;
}

export interface ItemArchivePurgeOptions {
  olderThanDays?: number;
}

export interface SaveAllResult {
  archiveIds: string[];
}

export interface PurgeResult {
  purgedArchiveIds: string[];
  purgedCount: number;
}

export interface GetArchiveResult {
  entry: ItemArchiveIndexEntry;
  snapshot?: ItemArchiveSnapshot;
}

function emptyIndex(worldId: string): ItemArchiveIndex {
  return {
    schemaVersion: ARCHIVE_SCHEMA_VERSION,
    worldId,
    updatedAt: new Date().toISOString(),
    entries: [],
  };
}

async function writeJsonAtomic(filePath: string, data: unknown): Promise<void> {
  await fs.mkdir(path.dirname(filePath), { recursive: true });
  const content = JSON.stringify(data, null, 2);
  const tmpPath = `${filePath}.${process.pid}.${Date.now()}.tmp`;
  await fs.writeFile(tmpPath, content, 'utf8');
  await fs.rename(tmpPath, filePath);
}

export class ItemArchiveStore {
  private readonly archiveRoot: string;

  constructor(options: ItemArchiveStoreOptions = {}) {
    this.archiveRoot =
      options.baseDir ?? path.join(getAppDataDir(), 'foundry-mcp-server', 'item-archive');
  }

  getWorldDir(worldId: string): string {
    return path.join(this.archiveRoot, worldId);
  }

  private indexPath(worldId: string): string {
    return path.join(this.getWorldDir(worldId), 'index.json');
  }

  private itemPath(worldId: string, archiveId: string): string {
    return path.join(this.getWorldDir(worldId), 'items', `${archiveId}.json`);
  }

  async readIndex(worldId: string): Promise<ItemArchiveIndex> {
    const indexFile = this.indexPath(worldId);
    try {
      const raw = await fs.readFile(indexFile, 'utf8');
      const parsed = JSON.parse(raw) as ItemArchiveIndex;
      return {
        ...emptyIndex(worldId),
        ...parsed,
        entries: parsed.entries ?? [],
      };
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
        return emptyIndex(worldId);
      }
      throw error;
    }
  }

  private async writeIndex(worldId: string, index: ItemArchiveIndex): Promise<void> {
    const next: ItemArchiveIndex = {
      ...index,
      schemaVersion: ARCHIVE_SCHEMA_VERSION,
      worldId,
      updatedAt: new Date().toISOString(),
    };
    await writeJsonAtomic(this.indexPath(worldId), next);
  }

  async saveAll(
    worldId: string,
    snapshots: ItemArchiveSnapshot[],
    settings: DeleteArchiveSettings,
    deletedBy: string
  ): Promise<SaveAllResult> {
    const index = await this.readIndex(worldId);
    const archiveIds: string[] = [];
    const deletedAt = new Date().toISOString();

    for (const snapshot of snapshots) {
      const archiveId = randomUUID();
      const archivedSnapshot: ItemArchiveSnapshot = {
        ...snapshot,
        meta: {
          ...snapshot.meta,
          deletedAt,
          deletedBy,
        },
      };

      const itemFile = this.itemPath(worldId, archiveId);
      const serialized = JSON.stringify(archivedSnapshot, null, 2);
      const byteSize = Buffer.byteLength(serialized, 'utf8');

      await writeJsonAtomic(itemFile, archivedSnapshot);

      const entry: ItemArchiveIndexEntry = {
        archiveId,
        originalId: snapshot.originalId,
        name: snapshot.meta.name,
        type: snapshot.meta.type,
        deletedAt,
        deletedBy,
        byteSize,
        ...(snapshot.meta.originalFolderId !== undefined
          ? { originalFolderId: snapshot.meta.originalFolderId }
          : {}),
        ...(snapshot.meta.originalFolderName !== undefined
          ? { originalFolderName: snapshot.meta.originalFolderName }
          : {}),
      };

      index.entries.push(entry);
      archiveIds.push(archiveId);
    }

    await this.writeIndex(worldId, index);
    await this.enforceRetention(worldId, settings);

    return { archiveIds };
  }

  async list(
    worldId: string,
    filters: ItemArchiveListFilters = {}
  ): Promise<ItemArchiveIndexEntry[]> {
    const index = await this.readIndex(worldId);
    let entries = index.entries;

    if (filters.nameFilter) {
      const needle = filters.nameFilter.toLowerCase();
      entries = entries.filter(entry => entry.name.toLowerCase().includes(needle));
    }

    if (filters.type) {
      entries = entries.filter(entry => entry.type === filters.type);
    }

    if (filters.deletedSince) {
      const sinceMs = Date.parse(filters.deletedSince);
      entries = entries.filter(entry => Date.parse(entry.deletedAt) >= sinceMs);
    }

    return entries.sort((a, b) => Date.parse(b.deletedAt) - Date.parse(a.deletedAt));
  }

  async get(
    worldId: string,
    archiveId: string,
    options: ItemArchiveGetOptions = {}
  ): Promise<GetArchiveResult | null> {
    const index = await this.readIndex(worldId);
    const entry = index.entries.find(e => e.archiveId === archiveId);
    if (!entry) {
      return null;
    }

    if (!options.includeDocument) {
      return { entry };
    }

    try {
      const raw = await fs.readFile(this.itemPath(worldId, archiveId), 'utf8');
      const snapshot = JSON.parse(raw) as ItemArchiveSnapshot;
      return { entry, snapshot };
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
        return { entry };
      }
      throw error;
    }
  }

  async purge(
    worldId: string,
    settings: DeleteArchiveSettings,
    options: ItemArchivePurgeOptions = {}
  ): Promise<PurgeResult> {
    const index = await this.readIndex(worldId);
    const policy = retentionPolicyFromSettings(settings);
    const olderThanDays = options.olderThanDays ?? policy.retentionDays;
    const archiveIds = selectEntriesForManualPurge(index.entries, olderThanDays);
    return this.removeEntries(worldId, index, archiveIds);
  }

  async enforceRetention(worldId: string, settings: DeleteArchiveSettings): Promise<PurgeResult> {
    const index = await this.readIndex(worldId);
    const policy = retentionPolicyFromSettings(settings);
    const archiveIds = selectEntriesForRetention(index.entries, policy);
    return this.removeEntries(worldId, index, archiveIds);
  }

  private async removeEntries(
    worldId: string,
    index: ItemArchiveIndex,
    archiveIds: string[]
  ): Promise<PurgeResult> {
    if (archiveIds.length === 0) {
      return { purgedArchiveIds: [], purgedCount: 0 };
    }

    const purgeSet = new Set(archiveIds);
    const remaining = index.entries.filter(entry => !purgeSet.has(entry.archiveId));

    await Promise.all(
      archiveIds.map(async archiveId => {
        try {
          await fs.unlink(this.itemPath(worldId, archiveId));
        } catch (error) {
          if ((error as NodeJS.ErrnoException).code !== 'ENOENT') {
            throw error;
          }
        }
      })
    );

    await this.writeIndex(worldId, { ...index, entries: remaining });

    return {
      purgedArchiveIds: archiveIds,
      purgedCount: archiveIds.length,
    };
  }
}

export const itemArchiveStore = new ItemArchiveStore();
