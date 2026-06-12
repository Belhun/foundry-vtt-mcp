import type { ItemArchiveSnapshot } from './item-archive.js';
import { fullReadWorldItem } from './item-snapshot.js';

export interface WorldItemArchiveContext {
  validateFoundryState(): void;
  listWorldItems(params: {
    type?: string;
    folder?: string;
    nameFilter?: string;
  }): Promise<Array<{ id: string; name: string; type: string }>>;
  auditLog(operation: string, data: any, result: 'success' | 'failure', error?: string): void;
}

async function resolveWorldItemIds(
  ctx: WorldItemArchiveContext,
  params: {
    ids?: string[];
    folder?: string;
    nameFilter?: string;
  }
): Promise<string[]> {
  const { ids, folder, nameFilter } = params;

  if (Array.isArray(ids) && ids.length > 0) {
    return ids;
  }

  if (folder && folder.trim().length > 0) {
    const matches = await ctx.listWorldItems({
      folder: folder.trim(),
      ...(nameFilter !== undefined ? { nameFilter } : {}),
    });
    return matches.map(m => m.id);
  }

  throw new Error('Either "ids" or "folder" is required to resolve world items');
}

export async function captureWorldItemSnapshots(
  ctx: WorldItemArchiveContext,
  params: {
    ids?: string[];
    folder?: string;
    nameFilter?: string;
  }
): Promise<{
  snapshots: ItemArchiveSnapshot[];
  notFoundIds?: string[];
}> {
  ctx.validateFoundryState();

  const idsToCapture = await resolveWorldItemIds(ctx, params);

  if (idsToCapture.length === 0) {
    return { snapshots: [] };
  }

  const snapshots: ItemArchiveSnapshot[] = [];
  const notFoundIds: string[] = [];

  for (const id of idsToCapture) {
    const item = (game as any).items?.get(id);
    if (item) {
      snapshots.push(fullReadWorldItem(item));
    } else {
      notFoundIds.push(id);
    }
  }

  ctx.auditLog('captureWorldItemSnapshots', { count: snapshots.length }, 'success');

  return {
    snapshots,
    ...(notFoundIds.length > 0 ? { notFoundIds } : {}),
  };
}

export async function restoreWorldItemFromSnapshot(
  ctx: WorldItemArchiveContext,
  params: {
    document: Record<string, unknown>;
    folder?: string;
  }
): Promise<{
  restored: { id: string; name: string; type: string; img?: string };
  folderId: string | null;
  folderName: string | null;
  idReused: boolean;
  warning?: string;
}> {
  ctx.validateFoundryState();

  const { document, folder } = params;

  if (!document || typeof document !== 'object') {
    throw new Error('document is required');
  }

  const itemData = foundry.utils.deepClone(document) as Record<string, any>;

  let idReused = false;
  let warning: string | undefined;
  const originalId = typeof itemData._id === 'string' ? itemData._id : undefined;

  if (originalId) {
    const existing = (game as any).items?.get(originalId);
    if (existing) {
      delete itemData._id;
      warning = `Original item id "${originalId}" is already in use; restored item received a new id`;
    } else {
      idReused = true;
    }
  }

  let folderDoc: any = null;
  const folderParam = folder?.trim();
  if (folderParam && folderParam.length > 0) {
    folderDoc =
      (game as any).folders?.find(
        (f: any) => f.type === 'Item' && (f.name === folderParam || f.id === folderParam)
      ) ?? null;

    if (!folderDoc) {
      folderDoc = await (Folder as any).create({
        name: folderParam,
        type: 'Item',
        parent: null,
      });
    }

    itemData.folder = folderDoc.id;
  } else if (itemData.folder) {
    const folderId =
      typeof itemData.folder === 'string'
        ? itemData.folder
        : (itemData.folder as { id?: string })?.id;
    folderDoc = folderId ? ((game as any).folders?.get(folderId) ?? null) : null;
    if (!folderDoc) {
      delete itemData.folder;
    } else {
      itemData.folder = folderDoc.id;
    }
  }

  try {
    const [created] = await (Item as any).createDocuments([itemData]);

    const result = {
      restored: {
        id: created.id,
        name: created.name,
        type: created.type,
        ...(created.img ? { img: created.img } : {}),
      },
      folderId: folderDoc ? folderDoc.id : null,
      folderName: folderDoc ? folderDoc.name : null,
      idReused,
      ...(warning ? { warning } : {}),
    };

    ctx.auditLog(
      'restoreWorldItemFromSnapshot',
      { restoredId: created.id, idReused, originalId: originalId ?? null },
      'success'
    );
    return result;
  } catch (error) {
    ctx.auditLog(
      'restoreWorldItemFromSnapshot',
      { originalId: originalId ?? null },
      'failure',
      error instanceof Error ? error.message : 'Unknown error'
    );
    throw error;
  }
}

export async function deleteWorldItems(
  ctx: WorldItemArchiveContext,
  params: {
    ids?: string[];
    folder?: string;
    nameFilter?: string;
  }
): Promise<{
  deleted: Array<{ id: string; name: string; type: string }>;
  failedIds?: string[];
}> {
  ctx.validateFoundryState();

  const idsToDelete = await resolveWorldItemIds(ctx, params);

  if (idsToDelete.length === 0) {
    return { deleted: [] };
  }

  const toDelete: Array<{ id: string; name: string; type: string }> = [];
  const failedIds: string[] = [];

  for (const id of idsToDelete) {
    const item = (game as any).items?.get(id);
    if (item) {
      toDelete.push({ id: item.id, name: item.name, type: item.type });
    } else {
      failedIds.push(id);
    }
  }

  if (toDelete.length === 0) {
    return {
      deleted: [],
      ...(failedIds.length > 0 ? { failedIds } : {}),
    };
  }

  try {
    await (Item as any).deleteDocuments(toDelete.map(d => d.id));

    ctx.auditLog('deleteWorldItems', { count: toDelete.length }, 'success');
    return {
      deleted: toDelete,
      ...(failedIds.length > 0 ? { failedIds } : {}),
    };
  } catch (error) {
    ctx.auditLog(
      'deleteWorldItems',
      { ids: idsToDelete },
      'failure',
      error instanceof Error ? error.message : 'Unknown error'
    );
    throw error;
  }
}
