import { z } from 'zod';
import type { DeleteArchiveSettings } from '@foundry-mcp/shared';
import { FoundryClient } from '../foundry-client.js';
import {
  buildArchivedEntries,
  fetchDeleteArchiveSettings,
  itemArchiveStore,
  requiresBulkDeleteConfirm,
} from '../item-archive/index.js';
import { Logger } from '../logger.js';
import { SystemRegistry } from '../systems/system-registry.js';
import { detectGameSystem, getCachedSystemId, type GameSystem } from '../utils/system-detection.js';
import type { SystemAdapter } from '../systems/types.js';

export interface CharacterToolsOptions {
  foundryClient: FoundryClient;
  logger: Logger;
  systemRegistry?: SystemRegistry;
}

export class CharacterTools {
  private foundryClient: FoundryClient;
  private logger: Logger;
  private systemRegistry: SystemRegistry | null;
  private cachedGameSystem: GameSystem | null = null;

  constructor({ foundryClient, logger, systemRegistry }: CharacterToolsOptions) {
    this.foundryClient = foundryClient;
    this.logger = logger.child({ component: 'CharacterTools' });
    this.systemRegistry = systemRegistry || null;
  }

  /**
   * Get or detect the game system (cached)
   */
  private async getGameSystem(): Promise<GameSystem> {
    if (!this.cachedGameSystem) {
      this.cachedGameSystem = await detectGameSystem(this.foundryClient, this.logger);
    }
    return this.cachedGameSystem;
  }

  /**
   * Resolve the active SystemAdapter, if any. Looks up by the raw
   * Foundry system id first (so adapters whose id isn't part of the
   * narrow `GameSystem` enum — e.g. 'dsa5', 'cosmere-rpg' — still
   * resolve), then falls back to the normalised GameSystem.
   */
  private async getAdapter(): Promise<SystemAdapter | null> {
    if (!this.systemRegistry) return null;
    // Ensure detection has populated the cached id (it's set as a side
    // effect of detectGameSystem, which getGameSystem wraps).
    await this.getGameSystem();
    const rawId = getCachedSystemId();
    if (rawId) {
      const byRaw = this.systemRegistry.getAdapter(rawId);
      if (byRaw) return byRaw;
    }
    return this.systemRegistry.getAdapter(this.cachedGameSystem ?? 'other');
  }

  /**
   * Tool: get-character
   * Retrieve detailed information about a specific character
   */
  getToolDefinitions() {
    return [
      {
        name: 'get-character',
        description:
          'Retrieve character information optimized for minimal token usage. Returns: full stats (abilities, skills, saves, AC, HP), action names, active effects/conditions (name only), and ALL items with minimal metadata (name, type, equipped status) without descriptions. PF2e-specific: includes traits arrays for items/actions, action costs, rarity, and level. D&D 5e-specific: includes attunement status. Perfect for filtering (e.g., "deviant" trait feats, "fire" trait spells in PF2e), checking equipment, or identifying what to investigate further. Use get-character-entity to fetch full details for specific items, actions, spells, or effects.',
        inputSchema: {
          type: 'object',
          properties: {
            identifier: {
              type: 'string',
              description: 'Character name or ID to look up',
            },
          },
          required: ['identifier'],
        },
      },
      {
        name: 'get-character-entity',
        description:
          'Retrieve full details for a specific entity from a character. Works for items (feats, equipment, spells), actions (strikes, special abilities), or effects/conditions. Returns complete description and all system data. Use this after get-character when you need detailed information about a specific entity.',
        inputSchema: {
          type: 'object',
          properties: {
            characterIdentifier: {
              type: 'string',
              description: 'Character name or ID',
            },
            entityIdentifier: {
              type: 'string',
              description:
                'Entity name or ID (can be item ID, action name, spell name, or effect name)',
            },
          },
          required: ['characterIdentifier', 'entityIdentifier'],
        },
      },
      {
        name: 'list-characters',
        description: 'List all available characters with basic information',
        inputSchema: {
          type: 'object',
          properties: {
            type: {
              type: 'string',
              description: 'Optional filter by character type (e.g., "character", "npc")',
            },
          },
        },
      },
      {
        name: 'use-item',
        description:
          'Use an item on a character (cast spell, use ability, activate feature, consume item). Opens the item dialog in Foundry VTT for the GM to configure options and confirm. Optionally specify targets by name. Returns immediately with status "initiated" - tell the user to check Foundry for any dialogs. Works across systems: D&D 5e, PF2e, DSA5. Use get-character or search-character-items first to see available items/spells.',
        inputSchema: {
          type: 'object',
          properties: {
            actorIdentifier: {
              type: 'string',
              description: 'Character using the item (name or ID)',
            },
            itemIdentifier: {
              type: 'string',
              description: 'Item name or ID (spell, feat, equipment, consumable, etc.)',
            },
            targets: {
              type: 'array',
              items: { type: 'string' },
              description:
                'Target character/token names or IDs. Use ["self"] to target the caster. If omitted, GM selects targets in Foundry.',
            },
            consume: {
              type: 'boolean',
              description: 'Whether to consume charges/uses (default: true)',
            },
            spellLevel: {
              type: 'number',
              description: 'For spells: cast at a higher level than base (D&D 5e upcasting)',
            },
          },
          required: ['actorIdentifier', 'itemIdentifier'],
        },
      },
      {
        name: 'manage-world-items',
        description:
          'Manage Item documents in Foundry VTT. Specify the operation with "action":\n' +
          '- "create": Create world-level Items in the sidebar (not actor-attached). Good for reusable libraries. GM-only.\n' +
          '- "list": List world-level Items with optional type/folder/name filters.\n' +
          '- "update": Update existing world-level Items by ID. GM-only.\n' +
          '- "delete": Hard-delete world Items by ID or folder/name filter. When delete archive is enabled, captures full snapshots on the MCP server before removal. Folder deletes without nameFilter and more than 10 items require confirm: true. GM-only.\n' +
          '- "list-deleted": Search MCP server item archive (deleted snapshots) by nameFilter, type, or deletedSince. GM-only.\n' +
          '- "get-deleted": Fetch one archived item by archiveId; set includeDocument for full restore-grade snapshot. GM-only.\n' +
          '- "restore-deleted": Restore an archived item to Foundry by archiveId or originalId (optional nameFilter, optional folder override). GM-only.\n' +
          '- "purge-deleted": Manually purge archived items older than olderThanDays (defaults to retention setting). GM-only.\n' +
          '- "add-to-actor": Create and attach Items directly to an existing actor. GM-only.\n' +
          '- "clone-from-character": Clone an actor-embedded Item to a world Item with full fidelity (img, properties, activities, materials, effects). GM-only.',
        inputSchema: {
          type: 'object',
          properties: {
            action: {
              type: 'string',
              enum: [
                'create',
                'list',
                'update',
                'delete',
                'list-deleted',
                'get-deleted',
                'restore-deleted',
                'purge-deleted',
                'add-to-actor',
                'clone-from-character',
              ],
              description:
                'Operation to perform: world item CRUD, delete archive (list-deleted, get-deleted, restore-deleted, purge-deleted), add-to-actor, or clone-from-character.',
            },
            items: {
              type: 'array',
              minItems: 1,
              description:
                'Required for "create" and "add-to-actor". One or more items to create. Each item requires a name and a type valid for the active game system (e.g. "action", "talent", "weapon"). For Cosmere RPG add-to-actor, pass system-specific data via the "system" field.',
              items: {
                type: 'object',
                properties: {
                  name: { type: 'string', description: 'Display name of the item' },
                  type: {
                    type: 'string',
                    description:
                      'Item type valid for the active system (e.g. "action", "talent", "weapon")',
                  },
                  img: {
                    type: 'string',
                    description: 'Optional icon path (e.g. "icons/svg/explosion.svg")',
                  },
                  system: {
                    type: 'object',
                    description:
                      "System-specific data (free-form). Passed through to Foundry's DataModel layer.",
                    additionalProperties: true,
                  },
                },
                required: ['name', 'type'],
              },
            },
            updates: {
              type: 'array',
              minItems: 1,
              description:
                'Required for "update". One or more item patches. Each entry must include "id" plus at least one field to change (name, img, system, folder).',
              items: {
                type: 'object',
                properties: {
                  id: { type: 'string', description: 'ID of the world Item to update' },
                  name: { type: 'string', description: 'New display name' },
                  img: { type: 'string', description: 'New icon path' },
                  system: {
                    type: 'object',
                    description:
                      'System-specific fields to update (merged into existing system data)',
                    additionalProperties: true,
                  },
                  folder: {
                    type: 'string',
                    description: 'Move item into this folder (name or ID). Created if absent.',
                  },
                },
                required: ['id'],
              },
            },
            folder: {
              type: 'string',
              description:
                'For "create": folder name/ID to place items in (created if absent). For "list" or "delete": filter to items inside this folder. For "restore-deleted": optional folder override when restoring.',
            },
            type: {
              type: 'string',
              description:
                'For "list": filter by item type (e.g. "action", "talent"). Omit to return all types.',
            },
            nameFilter: {
              type: 'string',
              description:
                'For "list": case-insensitive substring match on item name. For "delete": optional name filter when deleting by folder. For "list-deleted" and "restore-deleted": filter archived items by name.',
            },
            ids: {
              type: 'array',
              items: { type: 'string' },
              minItems: 1,
              description:
                'For "delete": world Item IDs to remove. Alternatively use folder (with optional nameFilter).',
            },
            confirm: {
              type: 'boolean',
              description:
                'For "delete": required true when deleting an entire folder (no nameFilter) with more than 10 items.',
            },
            archiveId: {
              type: 'string',
              description:
                'For "get-deleted" and "restore-deleted": archive entry id from list-deleted or delete response.',
            },
            originalId: {
              type: 'string',
              description:
                'For "restore-deleted": original Foundry item id when archiveId is not known.',
            },
            deletedSince: {
              type: 'string',
              description:
                'For "list-deleted": ISO timestamp; return items deleted at or after this time.',
            },
            includeDocument: {
              type: 'boolean',
              description:
                'For "get-deleted": include full restore-grade document in the response (default false).',
            },
            olderThanDays: {
              type: 'number',
              description:
                'For "purge-deleted": purge archive entries older than this many days (defaults to retention setting).',
            },
            actorIdentifier: {
              type: 'string',
              description:
                'For "add-to-actor" and "clone-from-character": actor name or ID (source actor for clone).',
            },
            itemIdentifier: {
              type: 'string',
              description:
                'For "clone-from-character": item name or ID on the source actor to clone into a world Item.',
            },
            name: {
              type: 'string',
              description:
                'For "clone-from-character": optional override name for the new world Item.',
            },
          },
          required: ['action'],
        },
      },
      {
        name: 'search-character-items',
        description:
          "Search within a character's items, spells, actions, and effects. More token-efficient than get-character when you need specific items. Supports text search (name/description) and type filtering. Returns matching items with full details including targeting info for spells. Use this to find specific spells, equipment, feats, or abilities without loading the entire character.",
        inputSchema: {
          type: 'object',
          properties: {
            characterIdentifier: {
              type: 'string',
              description: 'Character name or ID to search within',
            },
            query: {
              type: 'string',
              description:
                'Text to search for in item names and descriptions (case-insensitive). Leave empty to return all items of specified type.',
            },
            type: {
              type: 'string',
              description:
                'Filter by item type: "spell", "weapon", "armor", "equipment", "consumable", "feat", "feature", "action", "effect", or system-specific types. Leave empty to search all types.',
            },
            category: {
              type: 'string',
              description:
                'Additional category filter. For spells: "cantrip", "prepared", "innate", "focus". For items: "equipped", "carried", "invested".',
            },
            limit: {
              type: 'number',
              description: 'Maximum number of results to return (default: 20)',
            },
          },
          required: ['characterIdentifier'],
        },
      },
      {
        name: 'clone-character',
        description:
          'Clone an existing world actor (PC or NPC) with full stats, items, and equipment. Does not copy active combat effects by default. GM-only.',
        inputSchema: {
          type: 'object',
          properties: {
            sourceIdentifier: {
              type: 'string',
              description: 'Source actor name or ID to clone',
            },
            name: {
              type: 'string',
              description: 'Name for the new actor copy',
            },
            folder: {
              type: 'string',
              description: 'Optional folder for the new actor (created if absent)',
            },
            copyEffects: {
              type: 'boolean',
              description: 'Whether to copy active effects from the source (default false)',
            },
          },
          required: ['sourceIdentifier', 'name'],
        },
      },
      {
        name: 'update-character',
        description:
          'Update narrative and identity fields on an actor: biography, appearance, personality traits, ideals, bonds, flaws, and physical details. GM-only.',
        inputSchema: {
          type: 'object',
          properties: {
            identifier: {
              type: 'string',
              description: 'Actor name or ID to update',
            },
            name: { type: 'string', description: 'New display name' },
            biography: { type: 'string', description: 'HTML or plain biography/backstory text' },
            appearance: { type: 'string', description: 'General appearance summary' },
            gender: { type: 'string' },
            faith: { type: 'string', description: 'Deity or religious tradition' },
            age: { type: 'string' },
            height: { type: 'string' },
            weight: { type: 'string' },
            eyes: { type: 'string' },
            skin: { type: 'string' },
            hair: { type: 'string' },
            trait: { type: 'string', description: 'Personality trait' },
            ideal: { type: 'string' },
            bond: { type: 'string' },
            flaw: { type: 'string' },
          },
          required: ['identifier'],
        },
      },
    ];
  }

  async handleGetCharacter(args: any): Promise<any> {
    const schema = z.object({
      identifier: z.string().min(1, 'Character identifier cannot be empty'),
    });

    const { identifier } = schema.parse(args);

    this.logger.info('Getting character information', { identifier });

    try {
      const characterData = await this.foundryClient.query('foundry-mcp-bridge.getCharacterInfo', {
        characterName: identifier,
      });

      this.logger.debug('Successfully retrieved character data', {
        characterId: characterData.id,
        characterName: characterData.name,
      });

      // Format the response for Claude
      return await this.formatCharacterResponse(characterData);
    } catch (error) {
      this.logger.error('Failed to get character information', error);
      throw new Error(
        `Failed to retrieve character "${identifier}": ${error instanceof Error ? error.message : 'Unknown error'}`
      );
    }
  }

  async handleGetCharacterEntity(args: any): Promise<any> {
    const schema = z.object({
      characterIdentifier: z.string().min(1, 'Character identifier cannot be empty'),
      entityIdentifier: z.string().min(1, 'Entity identifier cannot be empty'),
    });

    const { characterIdentifier, entityIdentifier } = schema.parse(args);

    this.logger.info('Getting character entity', { characterIdentifier, entityIdentifier });

    try {
      const result = await this.foundryClient.query('foundry-mcp-bridge.getCharacterEntity', {
        characterIdentifier,
        entityIdentifier,
      });

      if (!result?.success || !result.entity) {
        throw new Error(
          `Entity "${entityIdentifier}" not found on character "${characterIdentifier}"`
        );
      }

      const { entityType, entity } = result;

      this.logger.debug('Successfully retrieved entity', {
        entityType,
        entityName: entity.name,
      });

      if (entityType === 'item') {
        const system = entity.system || {};
        return {
          entityType: 'item',
          id: entity.id,
          name: entity.name,
          type: entity.type,
          description:
            entity.description || system?.description?.value || system?.description || '',
          traits: system?.traits?.value || [],
          rarity: system?.traits?.rarity || 'common',
          level: system?.level?.value ?? system?.level,
          actionType: system?.actionType?.value,
          actions: system?.actions?.value,
          quantity: system?.quantity || 1,
          equipped: system?.equipped,
          attunement: system?.attunement,
          hasImage: !!entity.img,
          img: entity.img,
          imageUrl: entity.img,
          system,
          ...(entity.effects ? { effects: entity.effects } : {}),
        };
      }

      if (entityType === 'action') {
        return {
          entityType: 'action',
          name: entity.name,
          type: entity.type,
          itemId: entity.itemId,
          traits: entity.traits || [],
          variants: entity.variants || [],
          ready: entity.ready,
          description: entity.description || 'Action from character strikes/abilities',
        };
      }

      if (entityType === 'effect') {
        return {
          entityType: 'effect',
          id: entity.id,
          name: entity.name || entity.label,
          description: entity.description || entity.name || entity.label,
          traits: entity.traits || [],
          duration: entity.duration,
          changes: entity.changes,
          icon: entity.icon,
          disabled: entity.disabled,
        };
      }

      return { entityType, ...entity };
    } catch (error) {
      this.logger.error('Failed to get character entity', error);
      throw new Error(
        `Failed to retrieve entity "${entityIdentifier}" from character "${characterIdentifier}": ${error instanceof Error ? error.message : 'Unknown error'}`
      );
    }
  }

  async handleListCharacters(args: any): Promise<any> {
    const schema = z.object({
      type: z.string().optional(),
    });

    const { type } = schema.parse(args);

    this.logger.info('Listing characters', { type });

    try {
      const actors = await this.foundryClient.query('foundry-mcp-bridge.listActors', { type });

      this.logger.debug('Successfully retrieved character list', { count: actors.length });

      // Format the response for Claude
      return {
        characters: actors.map((actor: any) => ({
          id: actor.id,
          name: actor.name,
          type: actor.type,
          hasImage: !!actor.img,
        })),
        total: actors.length,
        filtered: type ? `Filtered by type: ${type}` : 'All characters',
      };
    } catch (error) {
      this.logger.error('Failed to list characters', error);
      throw new Error(
        `Failed to list characters: ${error instanceof Error ? error.message : 'Unknown error'}`
      );
    }
  }

  async handleCloneCharacter(args: any): Promise<any> {
    const schema = z.object({
      sourceIdentifier: z.string().min(1, 'Source identifier cannot be empty'),
      name: z.string().min(1, 'Name cannot be empty'),
      folder: z.string().optional(),
      copyEffects: z.boolean().optional(),
    });

    const { sourceIdentifier, name, folder, copyEffects } = schema.parse(args);

    this.logger.info('Cloning character', { sourceIdentifier, name, folder, copyEffects });

    try {
      const result = await this.foundryClient.query('foundry-mcp-bridge.cloneActorFromWorld', {
        sourceIdentifier,
        name,
        ...(folder !== undefined ? { folder } : {}),
        ...(copyEffects !== undefined ? { copyEffects } : {}),
      });

      this.logger.debug('Successfully cloned character', result);
      return result;
    } catch (error) {
      this.logger.error('Failed to clone character', error);
      throw new Error(
        `Failed to clone "${sourceIdentifier}" as "${name}": ${error instanceof Error ? error.message : 'Unknown error'}`
      );
    }
  }

  async handleUpdateCharacter(args: any): Promise<any> {
    const schema = z.object({
      identifier: z.string().min(1, 'Identifier cannot be empty'),
      name: z.string().optional(),
      biography: z.string().optional(),
      appearance: z.string().optional(),
      gender: z.string().optional(),
      faith: z.string().optional(),
      age: z.string().optional(),
      height: z.string().optional(),
      weight: z.string().optional(),
      eyes: z.string().optional(),
      skin: z.string().optional(),
      hair: z.string().optional(),
      trait: z.string().optional(),
      ideal: z.string().optional(),
      bond: z.string().optional(),
      flaw: z.string().optional(),
    });

    const parsed = schema.parse(args);

    this.logger.info('Updating character details', {
      identifier: parsed.identifier,
      fields: Object.keys(parsed).filter(k => k !== 'identifier'),
    });

    try {
      const result = await this.foundryClient.query(
        'foundry-mcp-bridge.updateCharacterDetails',
        parsed
      );

      this.logger.debug('Successfully updated character details', result);
      return result;
    } catch (error) {
      this.logger.error('Failed to update character details', error);
      throw new Error(
        `Failed to update character "${parsed.identifier}": ${error instanceof Error ? error.message : 'Unknown error'}`
      );
    }
  }

  async handleUseItem(args: any): Promise<any> {
    const schema = z.object({
      actorIdentifier: z.string().min(1, 'Actor identifier cannot be empty'),
      itemIdentifier: z.string().min(1, 'Item identifier cannot be empty'),
      targets: z.array(z.string()).optional(),
      consume: z.boolean().optional(),
      spellLevel: z.number().optional(),
      skipDialog: z.boolean().optional(),
    });

    const { actorIdentifier, itemIdentifier, targets, consume, spellLevel, skipDialog } =
      schema.parse(args);

    this.logger.info('Using item', {
      actorIdentifier,
      itemIdentifier,
      targets,
      consume,
      spellLevel,
      skipDialog,
    });

    try {
      const result = await this.foundryClient.query('foundry-mcp-bridge.useItem', {
        actorIdentifier,
        itemIdentifier,
        targets,
        options: {
          consume: consume ?? true,
          spellLevel,
          skipDialog: skipDialog ?? true, // Default to skipping dialogs for MCP automation
        },
      });

      this.logger.debug('Successfully used item', {
        actorName: result.actorName,
        itemName: result.itemName,
        targets: result.targets,
      });

      return result;
    } catch (error) {
      this.logger.error('Failed to use item', error);
      throw new Error(
        `Failed to use item "${itemIdentifier}": ${error instanceof Error ? error.message : 'Unknown error'}`
      );
    }
  }

  async handleAddActorItems(args: any): Promise<any> {
    const itemSchema = z.object({
      name: z.string().min(1, 'Item name cannot be empty'),
      type: z.string().min(1, 'Item type cannot be empty'),
      img: z.string().optional(),
      system: z.record(z.any()).optional(),
    });

    const schema = z.object({
      actorIdentifier: z.string().min(1, 'Actor identifier cannot be empty'),
      items: z.array(itemSchema).min(1, 'At least one item is required'),
    });

    const { actorIdentifier, items } = schema.parse(args);

    this.logger.info('Adding items to actor', {
      actorIdentifier,
      count: items.length,
      types: items.map(i => i.type),
    });

    try {
      const result = await this.foundryClient.query('foundry-mcp-bridge.addActorItems', {
        actorIdentifier,
        items,
      });

      this.logger.debug('Successfully added actor items', {
        actorName: result.actorName,
        created: result.created?.length ?? 0,
      });

      return result;
    } catch (error) {
      this.logger.error('Failed to add actor items', error);
      throw new Error(
        `Failed to add items to "${actorIdentifier}": ${error instanceof Error ? error.message : 'Unknown error'}`
      );
    }
  }

  async handleUpdateWorldItems(args: any): Promise<any> {
    const updateEntrySchema = z.object({
      id: z.string().min(1, 'Item id cannot be empty'),
      name: z.string().optional(),
      img: z.string().optional(),
      system: z.record(z.any()).optional(),
      folder: z.string().optional(),
    });

    const schema = z.object({
      updates: z.array(updateEntrySchema).min(1, 'At least one update entry is required'),
    });

    const { updates } = schema.parse(args);

    this.logger.info('Updating world items', {
      count: updates.length,
      ids: updates.map(u => u.id),
    });

    try {
      const result = await this.foundryClient.query('foundry-mcp-bridge.updateWorldItems', {
        updates,
      });

      this.logger.debug('Successfully updated world items', { count: result.updated?.length ?? 0 });

      return result;
    } catch (error) {
      this.logger.error('Failed to update world items', error);
      throw new Error(
        `Failed to update world items: ${error instanceof Error ? error.message : 'Unknown error'}`
      );
    }
  }

  async handleListWorldItems(args: any): Promise<any> {
    const schema = z.object({
      type: z.string().optional(),
      folder: z.string().optional(),
      nameFilter: z.string().optional(),
    });

    const { type, folder, nameFilter } = schema.parse(args);

    this.logger.info('Listing world items', {
      type: type ?? null,
      folder: folder ?? null,
      nameFilter: nameFilter ?? null,
    });

    try {
      const items = await this.foundryClient.query('foundry-mcp-bridge.listWorldItems', {
        ...(type !== undefined ? { type } : {}),
        ...(folder !== undefined ? { folder } : {}),
        ...(nameFilter !== undefined ? { nameFilter } : {}),
      });

      this.logger.debug('Successfully listed world items', { count: items?.length ?? 0 });

      return {
        items: items ?? [],
        total: items?.length ?? 0,
      };
    } catch (error) {
      this.logger.error('Failed to list world items', error);
      throw new Error(
        `Failed to list world items: ${error instanceof Error ? error.message : 'Unknown error'}`
      );
    }
  }

  async handleCreateWorldItems(args: any): Promise<any> {
    const itemSchema = z.object({
      name: z.string().min(1, 'Item name cannot be empty'),
      type: z.string().min(1, 'Item type cannot be empty'),
      img: z.string().optional(),
      system: z.record(z.any()).optional(),
    });

    const schema = z.object({
      items: z.array(itemSchema).min(1, 'At least one item is required'),
      folder: z.string().optional(),
    });

    const { items, folder } = schema.parse(args);

    this.logger.info('Creating world items', {
      count: items.length,
      folder: folder ?? null,
      types: items.map(i => i.type),
    });

    try {
      const result = await this.foundryClient.query('foundry-mcp-bridge.createWorldItems', {
        items,
        folder,
      });

      this.logger.debug('Successfully created world items', {
        folderId: result.folderId,
        created: result.created?.length ?? 0,
      });

      return result;
    } catch (error) {
      this.logger.error('Failed to create world items', error);
      throw new Error(
        `Failed to create world items: ${error instanceof Error ? error.message : 'Unknown error'}`
      );
    }
  }

  async handleCloneCharacterItemToWorld(args: {
    characterIdentifier: string;
    itemIdentifier: string;
    folder?: string;
    name?: string;
  }): Promise<any> {
    const { characterIdentifier, itemIdentifier, folder, name } = args;

    this.logger.info('Cloning character item to world', {
      characterIdentifier,
      itemIdentifier,
      folder: folder ?? null,
    });

    try {
      const result = await this.foundryClient.query(
        'foundry-mcp-bridge.cloneCharacterItemToWorld',
        {
          characterIdentifier,
          itemIdentifier,
          ...(folder !== undefined ? { folder } : {}),
          ...(name !== undefined ? { name } : {}),
        }
      );

      this.logger.debug('Successfully cloned character item to world', {
        createdId: result.created?.id,
        createdName: result.created?.name,
      });

      return result;
    } catch (error) {
      this.logger.error('Failed to clone character item to world', error);
      throw new Error(
        `Failed to clone "${itemIdentifier}" from "${characterIdentifier}" to world: ${error instanceof Error ? error.message : 'Unknown error'}`
      );
    }
  }

  private async getDeleteArchiveSettings(): Promise<DeleteArchiveSettings> {
    return fetchDeleteArchiveSettings(this.foundryClient);
  }

  private async getWorldId(): Promise<string> {
    const worldData = await this.foundryClient.query('foundry-mcp-bridge.getWorldInfo');
    if (!worldData?.id) {
      throw new Error('Could not determine active world id from Foundry connection');
    }
    return worldData.id;
  }

  private async getDeletedByUserId(): Promise<string> {
    const ping = await this.foundryClient.query('foundry-mcp-bridge.ping');
    return ping?.userId ?? 'unknown';
  }

  private buildDeleteQueryParams(args: {
    ids?: string[];
    folder?: string;
    nameFilter?: string;
  }): Record<string, unknown> {
    return {
      ...(args.ids !== undefined ? { ids: args.ids } : {}),
      ...(args.folder !== undefined ? { folder: args.folder } : {}),
      ...(args.nameFilter !== undefined ? { nameFilter: args.nameFilter } : {}),
    };
  }

  async handleDeleteWorldItems(args: any): Promise<any> {
    const schema = z
      .object({
        ids: z.array(z.string()).optional(),
        folder: z.string().optional(),
        nameFilter: z.string().optional(),
        confirm: z.boolean().optional(),
      })
      .refine(
        data => (data.ids && data.ids.length > 0) || (data.folder && data.folder.trim().length > 0),
        {
          message: 'Either "ids" or "folder" is required for delete',
        }
      );

    const { ids, folder, nameFilter, confirm } = schema.parse(args);
    const deleteParams = this.buildDeleteQueryParams({
      ...(ids !== undefined ? { ids } : {}),
      ...(folder !== undefined ? { folder } : {}),
      ...(nameFilter !== undefined ? { nameFilter } : {}),
    });
    const settings = await this.getDeleteArchiveSettings();

    this.logger.info('Deleting world items', {
      idCount: ids?.length ?? 0,
      folder: folder ?? null,
      nameFilter: nameFilter ?? null,
      archiveEnabled: settings.deleteArchiveEnabled,
    });

    try {
      const capture = await this.foundryClient.query(
        'foundry-mcp-bridge.captureWorldItemSnapshots',
        deleteParams
      );
      const snapshots = capture?.snapshots ?? [];

      requiresBulkDeleteConfirm(folder, nameFilter, snapshots.length, confirm);

      if (snapshots.length === 0) {
        return {
          deleted: [],
          archived: [],
          ...(capture?.notFoundIds ? { notFoundIds: capture.notFoundIds } : {}),
        };
      }

      if (!settings.deleteArchiveEnabled) {
        const result = await this.foundryClient.query(
          'foundry-mcp-bridge.deleteWorldItems',
          deleteParams
        );

        this.logger.debug('Successfully deleted world items (legacy, no archive)', {
          count: result.deleted?.length ?? 0,
        });

        return {
          deleted: result.deleted ?? [],
          archived: [],
          ...(result.failedIds ? { failedIds: result.failedIds } : {}),
          ...(capture?.notFoundIds ? { notFoundIds: capture.notFoundIds } : {}),
        };
      }

      const worldId = await this.getWorldId();
      const deletedBy = await this.getDeletedByUserId();
      const { archiveIds } = await itemArchiveStore.saveAll(
        worldId,
        snapshots,
        settings,
        deletedBy
      );

      const result = await this.foundryClient.query(
        'foundry-mcp-bridge.deleteWorldItems',
        deleteParams
      );

      this.logger.debug('Successfully deleted world items with archive', {
        deletedCount: result.deleted?.length ?? 0,
        archivedCount: archiveIds.length,
      });

      return {
        deleted: result.deleted ?? [],
        archived: buildArchivedEntries(archiveIds, snapshots),
        ...(result.failedIds ? { failedIds: result.failedIds } : {}),
        ...(capture?.notFoundIds ? { notFoundIds: capture.notFoundIds } : {}),
      };
    } catch (error) {
      this.logger.error('Failed to delete world items', error);
      throw new Error(
        `Failed to delete world items: ${error instanceof Error ? error.message : 'Unknown error'}`
      );
    }
  }

  async handleListDeletedWorldItems(args: any): Promise<any> {
    const schema = z.object({
      nameFilter: z.string().optional(),
      type: z.string().optional(),
      deletedSince: z.string().optional(),
    });

    const filters = schema.parse(args);

    this.logger.info('Listing deleted world items from archive', filters);

    try {
      const worldId = await this.getWorldId();
      const entries = await itemArchiveStore.list(worldId, {
        ...(filters.nameFilter !== undefined ? { nameFilter: filters.nameFilter } : {}),
        ...(filters.type !== undefined ? { type: filters.type } : {}),
        ...(filters.deletedSince !== undefined ? { deletedSince: filters.deletedSince } : {}),
      });

      return {
        entries,
        total: entries.length,
      };
    } catch (error) {
      this.logger.error('Failed to list deleted world items', error);
      throw new Error(
        `Failed to list deleted world items: ${error instanceof Error ? error.message : 'Unknown error'}`
      );
    }
  }

  async handleGetDeletedWorldItem(args: any): Promise<any> {
    const schema = z.object({
      archiveId: z.string().min(1, 'archiveId is required for get-deleted'),
      includeDocument: z.boolean().optional(),
    });

    const { archiveId, includeDocument } = schema.parse(args);

    this.logger.info('Getting deleted world item from archive', {
      archiveId,
      includeDocument: !!includeDocument,
    });

    try {
      const worldId = await this.getWorldId();
      const result = await itemArchiveStore.get(worldId, archiveId, {
        includeDocument: includeDocument ?? false,
      });

      if (!result) {
        throw new Error(`Archive entry "${archiveId}" not found`);
      }

      return {
        entry: result.entry,
        ...(result.snapshot ? { snapshot: result.snapshot } : {}),
      };
    } catch (error) {
      this.logger.error('Failed to get deleted world item', error);
      throw new Error(
        `Failed to get deleted world item: ${error instanceof Error ? error.message : 'Unknown error'}`
      );
    }
  }

  async handleRestoreDeletedWorldItem(args: any): Promise<any> {
    const schema = z
      .object({
        archiveId: z.string().optional(),
        originalId: z.string().optional(),
        nameFilter: z.string().optional(),
        folder: z.string().optional(),
      })
      .refine(
        data =>
          (data.archiveId && data.archiveId.trim().length > 0) ||
          (data.originalId && data.originalId.trim().length > 0),
        {
          message: 'Either "archiveId" or "originalId" is required for restore-deleted',
        }
      );

    const { archiveId, originalId, nameFilter, folder } = schema.parse(args);

    this.logger.info('Restoring deleted world item from archive', {
      archiveId: archiveId ?? null,
      originalId: originalId ?? null,
      folder: folder ?? null,
    });

    try {
      const worldId = await this.getWorldId();
      let resolvedArchiveId = archiveId;

      if (!resolvedArchiveId && originalId) {
        const matches = (
          await itemArchiveStore.list(worldId, {
            ...(nameFilter !== undefined ? { nameFilter } : {}),
          })
        ).filter(entry => entry.originalId === originalId);

        if (matches.length === 0) {
          throw new Error(`No archived item found for originalId "${originalId}"`);
        }
        if (matches.length > 1) {
          throw new Error(
            `Multiple archive entries match originalId "${originalId}"; specify archiveId or narrow with nameFilter`
          );
        }
        resolvedArchiveId = matches[0]!.archiveId;
      }

      const archived = await itemArchiveStore.get(worldId, resolvedArchiveId!, {
        includeDocument: true,
      });

      if (!archived?.snapshot?.document) {
        throw new Error(`Archive snapshot document missing for "${resolvedArchiveId}"`);
      }

      const restoreResult = await this.foundryClient.query(
        'foundry-mcp-bridge.restoreWorldItemFromSnapshot',
        {
          document: archived.snapshot.document,
          ...(folder !== undefined ? { folder } : {}),
        }
      );

      return {
        ...restoreResult,
        archiveId: archived.entry.archiveId,
        originalId: archived.entry.originalId,
      };
    } catch (error) {
      this.logger.error('Failed to restore deleted world item', error);
      throw new Error(
        `Failed to restore deleted world item: ${error instanceof Error ? error.message : 'Unknown error'}`
      );
    }
  }

  async handlePurgeDeletedWorldItems(args: any): Promise<any> {
    const schema = z.object({
      olderThanDays: z.number().optional(),
    });

    const { olderThanDays } = schema.parse(args);
    const settings = await this.getDeleteArchiveSettings();

    this.logger.info('Purging deleted world items from archive', {
      olderThanDays: olderThanDays ?? null,
    });

    try {
      const worldId = await this.getWorldId();
      const result = await itemArchiveStore.purge(worldId, settings, {
        ...(olderThanDays !== undefined ? { olderThanDays } : {}),
      });

      return result;
    } catch (error) {
      this.logger.error('Failed to purge deleted world items', error);
      throw new Error(
        `Failed to purge deleted world items: ${error instanceof Error ? error.message : 'Unknown error'}`
      );
    }
  }

  async handleManageWorldItems(args: any): Promise<any> {
    const { action } = z
      .object({
        action: z.enum([
          'create',
          'list',
          'update',
          'delete',
          'list-deleted',
          'get-deleted',
          'restore-deleted',
          'purge-deleted',
          'add-to-actor',
          'clone-from-character',
        ]),
      })
      .parse(args);

    switch (action) {
      case 'create':
        return this.handleCreateWorldItems(args);
      case 'list':
        return this.handleListWorldItems(args);
      case 'update':
        return this.handleUpdateWorldItems(args);
      case 'delete':
        return this.handleDeleteWorldItems(args);
      case 'list-deleted':
        return this.handleListDeletedWorldItems(args);
      case 'get-deleted':
        return this.handleGetDeletedWorldItem(args);
      case 'restore-deleted':
        return this.handleRestoreDeletedWorldItem(args);
      case 'purge-deleted':
        return this.handlePurgeDeletedWorldItems(args);
      case 'add-to-actor':
        return this.handleAddActorItems(args);
      case 'clone-from-character': {
        const cloneSchema = z.object({
          action: z.literal('clone-from-character'),
          actorIdentifier: z
            .string()
            .min(1, 'actorIdentifier is required for clone-from-character'),
          itemIdentifier: z.string().min(1, 'itemIdentifier is required for clone-from-character'),
          folder: z.string().optional(),
          name: z.string().optional(),
        });
        const cloneArgs = cloneSchema.parse(args);
        return this.handleCloneCharacterItemToWorld({
          characterIdentifier: cloneArgs.actorIdentifier,
          itemIdentifier: cloneArgs.itemIdentifier,
          ...(cloneArgs.folder !== undefined ? { folder: cloneArgs.folder } : {}),
          ...(cloneArgs.name !== undefined ? { name: cloneArgs.name } : {}),
        });
      }
    }
  }

  async handleSearchCharacterItems(args: any): Promise<any> {
    const schema = z.object({
      characterIdentifier: z.string().min(1, 'Character identifier cannot be empty'),
      query: z.string().optional(),
      type: z.string().optional(),
      category: z.string().optional(),
      limit: z.number().optional(),
    });

    const { characterIdentifier, query, type, category, limit } = schema.parse(args);

    this.logger.info('Searching character items', {
      characterIdentifier,
      query,
      type,
      category,
      limit,
    });

    try {
      const result = await this.foundryClient.query('foundry-mcp-bridge.searchCharacterItems', {
        characterIdentifier,
        query,
        type,
        category,
        limit: limit ?? 20,
      });

      this.logger.debug('Successfully searched character items', {
        characterName: result.characterName,
        matchCount: result.matches?.length || 0,
      });

      return result;
    } catch (error) {
      this.logger.error('Failed to search character items', error);
      throw new Error(
        `Failed to search items for "${characterIdentifier}": ${error instanceof Error ? error.message : 'Unknown error'}`
      );
    }
  }

  private async formatCharacterResponse(characterData: any): Promise<any> {
    const response: any = {
      id: characterData.id,
      name: characterData.name,
      type: characterData.type,
      basicInfo: await this.extractBasicInfo(characterData),
      stats: await this.extractStats(characterData),
      items: this.formatItems(characterData.items || []),
      effects: this.formatEffects(characterData.effects || []),
      hasImage: !!characterData.img,
    };

    // Add actions with minimal data (name, traits, action cost only - no variants)
    if (characterData.actions && characterData.actions.length > 0) {
      response.actions = this.formatActions(characterData.actions);
    }

    // Add spellcasting data with spell lists
    if (characterData.spellcasting && characterData.spellcasting.length > 0) {
      response.spellcasting = this.formatSpellcasting(characterData.spellcasting);
    }

    // Exclude itemVariants and itemToggles - these are verbose and can be fetched via get-character-entity if needed

    return response;
  }

  private formatSpellcasting(spellcastingEntries: any[]): any[] {
    return spellcastingEntries.map(entry => {
      const formatted: any = {
        name: entry.name,
        type: entry.type,
      };

      // Include tradition for PF2e (arcane, divine, primal, occult)
      if (entry.tradition) {
        formatted.tradition = entry.tradition;
      }

      // Include spellcasting ability
      if (entry.ability) {
        formatted.ability = entry.ability;
      }

      // Include DC and attack bonus
      if (entry.dc) {
        formatted.dc = entry.dc;
      }
      if (entry.attack) {
        formatted.attack = entry.attack;
      }

      // Include spell slots if available
      if (entry.slots && Object.keys(entry.slots).length > 0) {
        formatted.slots = entry.slots;
      }

      // Format spells - minimal data for browsing, use get-character-entity for full details
      if (entry.spells && entry.spells.length > 0) {
        formatted.spells = entry.spells.map((spell: any) => {
          const spellData: any = {
            id: spell.id,
            name: spell.name,
            level: spell.level,
          };

          // Only include prepared status if it's false (assumed prepared by default)
          if (spell.prepared === false) {
            spellData.prepared = false;
          }

          // Include expended status if spell slot has been used
          if (spell.expended) {
            spellData.expended = true;
          }

          // Include traits for PF2e spells (for filtering by damage type, etc.)
          if (spell.traits && spell.traits.length > 0) {
            spellData.traits = spell.traits;
          }

          // Include action cost
          if (spell.actionCost) {
            spellData.actionCost = spell.actionCost;
          }

          // Include targeting info - helps Claude decide whether to specify targets
          if (spell.range) {
            spellData.range = spell.range;
          }
          if (spell.target) {
            spellData.target = spell.target;
          }
          if (spell.area) {
            spellData.area = spell.area;
          }

          return spellData;
        });

        formatted.spellCount = entry.spells.length;
      }

      return formatted;
    });
  }

  private formatActions(actions: any[]): any[] {
    // Return minimal action data - just enough to identify and filter
    return actions.map(action => {
      const formatted: any = {
        name: action.name,
        type: action.type,
      };

      // Include traits if present (for filtering, e.g., "fire" attacks, "concentrate" actions)
      if (action.traits && action.traits.length > 0) {
        formatted.traits = action.traits;
      }

      // Include action cost (e.g., 1, 2, 3 actions, reaction, free)
      if (action.actions !== undefined) {
        formatted.actionCost = action.actions;
      }

      // Include itemId for cross-referencing with items
      if (action.itemId) {
        formatted.itemId = action.itemId;
      }

      return formatted;
    });
  }

  private async extractBasicInfo(characterData: any): Promise<any> {
    // Extract common fields that exist across different game systems
    const basicInfo: any = {};

    // Let the active SystemAdapter (if it exposes extractBasicInfo) seed
    // system-specific fields first. Anything it returns wins; the legacy
    // cross-system extractor below only fills gaps.
    try {
      const adapter = await this.getAdapter();
      if (adapter && typeof adapter.extractBasicInfo === 'function') {
        const fromAdapter = adapter.extractBasicInfo(characterData);
        if (fromAdapter && typeof fromAdapter === 'object') {
          Object.assign(basicInfo, fromAdapter);
        }
      }
    } catch (error) {
      this.logger.warn('System adapter extractBasicInfo failed; falling back to legacy', { error });
    }

    const system = characterData.system || {};

    // D&D 5e / PF2e common fields (only fill if adapter didn't already)
    if (system.attributes) {
      if (system.attributes.hp && basicInfo.hitPoints === undefined) {
        basicInfo.hitPoints = {
          current: system.attributes.hp.value,
          max: system.attributes.hp.max,
          temp: system.attributes.hp.temp || 0,
        };
      }
      if (system.attributes.ac && basicInfo.armorClass === undefined) {
        basicInfo.armorClass = system.attributes.ac.value;
      }
    }

    // Level information (only if adapter didn't set it)
    if (basicInfo.level === undefined) {
      if (system.details?.level?.value) {
        basicInfo.level = system.details.level.value;
      } else if (typeof system.level === 'number') {
        basicInfo.level = system.level;
      }
    }

    // Class information
    if (system.details?.class) {
      basicInfo.class = system.details.class;
    }

    // Race/ancestry information
    // dnd5e 4.x+ stores race as an embedded item document; collapse to just the
    // identifying name to avoid dumping the full item (HTML description, advancement,
    // circular refs). Older data may store a plain string, which we pass through.
    if (system.details?.race) {
      const race = system.details.race;
      basicInfo.race =
        typeof race === 'string' ? race : race.name || race.identifier || race._id || 'Unknown';
    } else if (system.details?.ancestry) {
      const ancestry = system.details.ancestry;
      basicInfo.ancestry =
        typeof ancestry === 'string'
          ? ancestry
          : ancestry.name || ancestry.identifier || ancestry._id || 'Unknown';
    }

    return basicInfo;
  }

  private async extractStats(characterData: any): Promise<any> {
    // Try using system adapter if available. Lookup uses the raw Foundry
    // system id first so adapters whose id isn't part of the narrow
    // GameSystem enum (e.g. 'dsa5', 'cosmere-rpg') resolve correctly.
    try {
      const adapter = await this.getAdapter();
      if (adapter) {
        this.logger.debug('Using system adapter for character stats extraction', {
          system: adapter.getMetadata().id,
        });
        return adapter.extractCharacterStats(characterData);
      }
    } catch (error) {
      this.logger.warn('Failed to use system adapter, falling back to legacy extraction', {
        error,
      });
    }

    // Legacy extraction (backwards compatibility)
    const system = characterData.system || {};
    const stats: any = {};

    // Ability scores (D&D 5e style)
    if (system.abilities) {
      stats.abilities = {};
      for (const [key, ability] of Object.entries(system.abilities)) {
        if (typeof ability === 'object' && ability !== null) {
          stats.abilities[key] = {
            score: (ability as any).value || 10,
            modifier: (ability as any).mod || 0,
          };
        }
      }
    }

    // Skills
    if (system.skills) {
      stats.skills = {};
      for (const [key, skill] of Object.entries(system.skills)) {
        if (typeof skill === 'object' && skill !== null) {
          stats.skills[key] = {
            value: (skill as any).value || 0,
            proficient: (skill as any).proficient || false,
            ability: (skill as any).ability || '',
          };
        }
      }
    }

    // Saves
    if (system.saves) {
      stats.saves = {};
      for (const [key, save] of Object.entries(system.saves)) {
        if (typeof save === 'object' && save !== null) {
          stats.saves[key] = {
            value: (save as any).value || 0,
            proficient: (save as any).proficient || false,
          };
        }
      }
    }

    return stats;
  }

  private formatItems(items: any[]): any[] {
    // Return ALL items with minimal data
    return items.map(item => {
      // Return minimal data - just enough to identify and filter items
      const formattedItem: any = {
        id: item.id,
        name: item.name,
        type: item.type,
      };

      // Include quantity if present
      if (item.system?.quantity !== undefined && item.system.quantity !== 1) {
        formattedItem.quantity = item.system.quantity;
      }

      // Include traits for PF2e items (feats, equipment, spells, etc.)
      if (item.system?.traits?.value) {
        formattedItem.traits = Array.isArray(item.system.traits.value)
          ? item.system.traits.value
          : [];
      }

      // Include rarity for PF2e items
      if (item.system?.traits?.rarity) {
        formattedItem.rarity = item.system.traits.rarity;
      }

      // Include level for PF2e items (feats, spells, etc.)
      if (item.system?.level?.value !== undefined) {
        formattedItem.level = item.system.level.value;
      } else if (item.system?.level !== undefined) {
        formattedItem.level = item.system.level;
      }

      // Include action cost for PF2e feats/actions
      if (item.system?.actionType?.value) {
        formattedItem.actionType = item.system.actionType.value;
      }

      // Include equipped status for equippable items
      if (item.system?.equipped !== undefined) {
        formattedItem.equipped = item.system.equipped;
      }

      // Include attuned status for D&D 5e magic items
      if (item.system?.attunement !== undefined) {
        formattedItem.attunement = item.system.attunement;
      }

      return formattedItem;
    });
  }

  private formatEffects(effects: any[]): any[] {
    return effects.map(effect => ({
      id: effect.id,
      name: effect.name,
      disabled: effect.disabled,
      duration: effect.duration
        ? {
            type: effect.duration.type,
            remaining: effect.duration.remaining,
          }
        : null,
      hasIcon: !!effect.icon,
    }));
  }

  private truncateText(text: string, maxLength: number): string {
    if (!text || text.length <= maxLength) {
      return text;
    }
    return text.substring(0, maxLength - 3) + '...';
  }
}
