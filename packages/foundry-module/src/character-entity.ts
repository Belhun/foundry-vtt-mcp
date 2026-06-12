import { sanitizeData, sanitizeItemSystem } from './item-serialization.js';

export interface CharacterEntityContext {
  validateFoundryState(): void;
}

/**
 * Get detailed information about a specific entity within a character (item, action, or effect).
 */
export async function getCharacterEntity(
  ctx: CharacterEntityContext,
  data: {
    characterIdentifier: string;
    entityIdentifier: string;
  }
): Promise<any> {
  ctx.validateFoundryState();

  try {
    const actors = game.actors?.contents || [];
    const character = actors.find(
      (actor: any) =>
        actor.id === data.characterIdentifier ||
        actor.name.toLowerCase() === data.characterIdentifier.toLowerCase()
    );

    if (!character) {
      throw new Error(`Character not found: "${data.characterIdentifier}"`);
    }

    const items = character.items?.contents || [];
    let entity: any = items.find(
      (item: any) =>
        item.id === data.entityIdentifier ||
        item.name.toLowerCase() === data.entityIdentifier.toLowerCase()
    );

    if (entity) {
      const entityAny = entity as any;
      const itemObject = entityAny.toObject?.() ?? {};
      const system = sanitizeItemSystem(entity);
      const description =
        system?.description?.value ||
        system?.description ||
        entityAny.system?.description?.value ||
        entityAny.system?.description ||
        '';

      return {
        success: true,
        entityType: 'item',
        entity: {
          id: entity.id,
          name: entity.name,
          type: entity.type,
          img: entity.img || itemObject.img,
          description,
          system,
          ...(Array.isArray(itemObject.effects) && itemObject.effects.length > 0
            ? { effects: sanitizeData(itemObject.effects) }
            : {}),
        },
      };
    }

    if ((character as any).system?.actions) {
      const actions = Array.isArray((character as any).system.actions)
        ? (character as any).system.actions
        : Object.values((character as any).system.actions || {});

      entity = actions.find(
        (action: any) =>
          action.id === data.entityIdentifier ||
          action.name?.toLowerCase() === data.entityIdentifier.toLowerCase()
      );

      if (entity) {
        return {
          success: true,
          entityType: 'action',
          entity,
        };
      }
    }

    const effects = character.effects?.contents || [];
    entity = effects.find(
      (effect: any) =>
        effect.id === data.entityIdentifier ||
        effect.name?.toLowerCase() === data.entityIdentifier.toLowerCase()
    );

    if (entity) {
      return {
        success: true,
        entityType: 'effect',
        entity: {
          id: entity.id,
          name: entity.name || entity.label,
          icon: entity.icon,
          disabled: entity.disabled,
          duration: entity.duration,
          changes: entity.changes,
        },
      };
    }

    throw new Error(
      `Entity not found: "${data.entityIdentifier}" in character "${character.name}"`
    );
  } catch (error) {
    throw new Error(
      `Failed to get character entity: ${error instanceof Error ? error.message : 'Unknown error'}`
    );
  }
}
