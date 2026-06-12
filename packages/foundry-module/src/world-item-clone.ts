/** System keys that only apply to actor-embedded items, not world Items */
export const ACTOR_ONLY_ITEM_SYSTEM_KEYS = [
  'prepared',
  'preparation',
  'sourceItem',
  'sourceClass',
  'location',
  'equipped',
  'attuned',
  'attunement',
  'container',
  'invested',
  'containerId',
  'quantity',
] as const;

export interface WorldItemCloneContext {
  validateFoundryState(): void;
  findActorByIdentifier(identifier: string): any;
  auditLog(operation: string, data: any, result: 'success' | 'failure', error?: string): void;
}

/**
 * Remove actor-embedded state from an item document cloned via toObject().
 */
export function stripActorOnlyItemFields(itemData: Record<string, any>): void {
  delete itemData._id;
  delete itemData.parent;
  delete itemData.actor;
  delete itemData.ownership;

  if (itemData.system && typeof itemData.system === 'object') {
    for (const key of ACTOR_ONLY_ITEM_SYSTEM_KEYS) {
      delete itemData.system[key];
    }
  }

  if (Array.isArray(itemData.effects)) {
    for (const effect of itemData.effects) {
      if (!effect || typeof effect !== 'object') continue;
      delete effect._id;
      delete effect.parent;
      delete effect.transfer;
    }
  }
}

/**
 * Clone a character-embedded Item to a world-level Item with full fidelity.
 * Uses item.toObject(), strips actor-only fields, and preserves img, system
 * (properties, activities, materials), and embedded effects.
 */
export async function cloneCharacterItemToWorld(
  ctx: WorldItemCloneContext,
  params: {
    characterIdentifier: string;
    itemIdentifier: string;
    folder?: string;
    name?: string;
  }
): Promise<{
  source: { actorId: string; actorName: string; itemId: string; itemName: string };
  folderId: string | null;
  folderName: string | null;
  created: { id: string; name: string; type: string; img?: string };
}> {
  ctx.validateFoundryState();

  const { characterIdentifier, itemIdentifier, folder, name } = params;

  const actor = ctx.findActorByIdentifier(characterIdentifier);
  if (!actor) {
    throw new Error(`Character not found: "${characterIdentifier}"`);
  }

  const item = actor.items.find(
    (it: Item) =>
      it.id === itemIdentifier || it.name?.toLowerCase() === itemIdentifier.toLowerCase()
  );
  if (!item) {
    throw new Error(`Item not found: "${itemIdentifier}" on character "${actor.name}"`);
  }

  const itemData = foundry.utils.deepClone((item as any).toObject()) as Record<string, any>;
  stripActorOnlyItemFields(itemData);

  if (name && name.trim().length > 0) {
    itemData.name = name.trim();
  }

  let folderDoc: any = null;
  if (folder && folder.trim().length > 0) {
    const folderTrimmed = folder.trim();
    folderDoc =
      (game as any).folders?.find(
        (f: any) => f.type === 'Item' && (f.name === folderTrimmed || f.id === folderTrimmed)
      ) ?? null;

    if (!folderDoc) {
      folderDoc = await (Folder as any).create({
        name: folderTrimmed,
        type: 'Item',
        parent: null,
      });
    }

    itemData.folder = folderDoc.id;
  }

  try {
    const [created] = await (Item as any).createDocuments([itemData]);

    const result = {
      source: {
        actorId: actor.id,
        actorName: actor.name,
        itemId: item.id,
        itemName: item.name,
      },
      folderId: folderDoc ? folderDoc.id : null,
      folderName: folderDoc ? folderDoc.name : null,
      created: {
        id: created.id,
        name: created.name,
        type: created.type,
        ...(created.img ? { img: created.img } : {}),
      },
    };

    ctx.auditLog(
      'cloneCharacterItemToWorld',
      {
        characterIdentifier,
        itemIdentifier,
        folder: folder ?? null,
        createdId: created.id,
      },
      'success'
    );
    return result;
  } catch (error) {
    ctx.auditLog(
      'cloneCharacterItemToWorld',
      { characterIdentifier, itemIdentifier, folder: folder ?? null },
      'failure',
      error instanceof Error ? error.message : 'Unknown error'
    );
    throw error;
  }
}
