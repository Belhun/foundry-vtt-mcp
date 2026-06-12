import { ARCHIVE_SCHEMA_VERSION, type ItemArchiveSnapshot } from './item-archive.js';
import { safeJSONStringify } from './item-serialization.js';

export { safeJSONStringify };

const RUNTIME_DOCUMENT_KEYS = ['parent', 'collection', 'document', 'apps'] as const;

function stripRuntimeDocumentFields(doc: Record<string, unknown>): void {
  for (const key of RUNTIME_DOCUMENT_KEYS) {
    delete doc[key];
  }
}

function stripEffectRuntimeFields(effects: unknown): void {
  if (!Array.isArray(effects)) {
    return;
  }

  for (const effect of effects) {
    if (!effect || typeof effect !== 'object') {
      continue;
    }
    delete (effect as Record<string, unknown>).parent;
  }
}

function resolveFolderMeta(item: Item): {
  originalFolderId: string | null;
  originalFolderName: string | null;
} {
  const folderRef = (item as { folder?: { id?: string; name?: string } | string | null }).folder;

  if (folderRef && typeof folderRef === 'object') {
    return {
      originalFolderId: folderRef.id ?? null,
      originalFolderName: folderRef.name ?? null,
    };
  }

  if (typeof folderRef === 'string') {
    return {
      originalFolderId: folderRef,
      originalFolderName: null,
    };
  }

  return {
    originalFolderId: null,
    originalFolderName: null,
  };
}

/**
 * Capture a restore-grade world item document. Uses toObject() + Set/Map JSON round-trip;
 * does not call sanitizeData() or stripActorOnlyItemFields().
 */
export function fullReadWorldItem(item: Item): ItemArchiveSnapshot {
  const raw = foundry.utils.deepClone(
    (item as { toObject: () => Record<string, unknown> }).toObject()
  );
  const document = JSON.parse(safeJSONStringify(raw)) as Record<string, unknown>;

  stripRuntimeDocumentFields(document);
  stripEffectRuntimeFields(document.effects);

  const folderMeta = resolveFolderMeta(item);

  return {
    schemaVersion: ARCHIVE_SCHEMA_VERSION,
    capturedAt: new Date().toISOString(),
    originalId: item.id ?? '',
    meta: {
      name: item.name ?? '',
      type: item.type ?? '',
      originalFolderId: folderMeta.originalFolderId,
      originalFolderName: folderMeta.originalFolderName,
    },
    document,
  };
}
