import { beforeAll, describe, expect, it } from 'vitest';
import { ARCHIVE_SCHEMA_VERSION as SHARED_ARCHIVE_SCHEMA_VERSION } from '@foundry-mcp/shared';
import { ARCHIVE_SCHEMA_VERSION } from './item-archive.js';
import { fullReadWorldItem, safeJSONStringify } from './item-snapshot.js';

function deepClone<T>(value: T): T {
  return structuredClone(value);
}

function createBorrowedKnowledgeFixture(): Record<string, unknown> {
  return {
    _id: 'spellBorrowedKnowledge01',
    name: 'Borrowed Knowledge',
    type: 'spell',
    img: 'icons/magic/light/orb-hand-green.webp',
    folder: 'folderMcpSpells01',
    sort: 200,
    ownership: { default: 0 },
    flags: { 'foundry-mcp': { clonedFrom: 'Belhun' } },
    parent: { id: 'should-be-stripped' },
    collection: { name: 'should-be-stripped' },
    document: { id: 'should-be-stripped' },
    apps: { size: 0 },
    system: {
      level: 2,
      school: 'div',
      properties: new Set(['vocal', 'somatic', 'material']),
      materials: {
        value: 'a book worth at least 25 gp',
        consumed: false,
        cost: 25,
        supply: 0,
      },
      activities: {
        castBorrowed01: {
          type: 'cast',
          _id: 'castBorrowed01',
          sort: 0,
          activation: { type: 'action', value: 1 },
          consumption: { targets: [] },
          description: { chatFlavor: '' },
          duration: { units: 'inst', concentration: false },
          range: { value: 'self' },
          target: { template: { contiguous: false, units: 'ft' } },
        },
      },
      source: { book: 'PHB 2024', page: '248' },
    },
    effects: [
      {
        _id: 'effectBorrowed01',
        name: 'Borrowed Knowledge',
        changes: [{ key: 'system.skills.arc.bonuses.check', mode: 2, value: '1d4' }],
        duration: { startTime: null, seconds: 3600, combat: null, rounds: null, turns: null },
        flags: { dnd5e: { dependents: [] } },
        transfer: true,
        parent: { id: 'effect-parent-stripped' },
      },
    ],
  };
}

function createMockItem(overrides: Record<string, unknown> = {}): Item {
  const baseDoc = createBorrowedKnowledgeFixture();
  const doc = { ...baseDoc, ...overrides };

  return {
    id: String(doc._id),
    name: String(doc.name),
    type: String(doc.type),
    folder: {
      id: 'folderMcpSpells01',
      name: 'MCP Spells',
    },
    toObject: () => deepClone(doc),
  } as unknown as Item;
}

beforeAll(() => {
  (globalThis as { foundry?: { utils: { deepClone: typeof deepClone } } }).foundry = {
    utils: { deepClone },
  };
});

describe('item-archive shim', () => {
  it('keeps ARCHIVE_SCHEMA_VERSION in sync with shared', () => {
    expect(ARCHIVE_SCHEMA_VERSION).toBe(SHARED_ARCHIVE_SCHEMA_VERSION);
  });
});

describe('safeJSONStringify', () => {
  it('serializes Set and Map values for JSON round-trip', () => {
    const payload = {
      properties: new Set(['vocal', 'material']),
      lookup: new Map([['school', 'div']]),
    };

    const parsed = JSON.parse(safeJSONStringify(payload)) as {
      properties: string[];
      lookup: Record<string, string>;
    };

    expect(parsed.properties).toEqual(['vocal', 'material']);
    expect(parsed.lookup).toEqual({ school: 'div' });
  });
});

describe('fullReadWorldItem', () => {
  it('captures Borrowed Knowledge-like spell with full fidelity fields', () => {
    const item = createMockItem();
    const snapshot = fullReadWorldItem(item);

    expect(snapshot.schemaVersion).toBe(ARCHIVE_SCHEMA_VERSION);
    expect(snapshot.originalId).toBe('spellBorrowedKnowledge01');
    expect(snapshot.meta).toEqual({
      name: 'Borrowed Knowledge',
      type: 'spell',
      originalFolderId: 'folderMcpSpells01',
      originalFolderName: 'MCP Spells',
    });
    expect(snapshot.capturedAt).toMatch(/^\d{4}-\d{2}-\d{2}T/);

    const doc = snapshot.document;
    expect(doc._id).toBe('spellBorrowedKnowledge01');
    expect(doc.img).toBe('icons/magic/light/orb-hand-green.webp');
    expect(doc.folder).toBe('folderMcpSpells01');
    expect(doc.sort).toBe(200);
    expect(doc.ownership).toEqual({ default: 0 });
    expect(doc.flags).toEqual({ 'foundry-mcp': { clonedFrom: 'Belhun' } });

    expect(doc.parent).toBeUndefined();
    expect(doc.collection).toBeUndefined();
    expect(doc.document).toBeUndefined();
    expect(doc.apps).toBeUndefined();

    const system = doc.system as Record<string, unknown>;
    expect(system.level).toBe(2);
    expect(system.school).toBe('div');
    expect(system.properties).toEqual(['vocal', 'somatic', 'material']);
    expect(system.materials).toEqual({
      value: 'a book worth at least 25 gp',
      consumed: false,
      cost: 25,
      supply: 0,
    });

    const activities = system.activities as Record<string, unknown>;
    expect(activities.castBorrowed01).toMatchObject({
      type: 'cast',
      _id: 'castBorrowed01',
      activation: { type: 'action', value: 1 },
    });

    const effects = doc.effects as Array<Record<string, unknown>>;
    expect(effects).toHaveLength(1);
    expect(effects[0]).toMatchObject({
      _id: 'effectBorrowed01',
      name: 'Borrowed Knowledge',
      transfer: true,
      changes: [{ key: 'system.skills.arc.bonuses.check', mode: 2, value: '1d4' }],
      duration: { startTime: null, seconds: 3600, combat: null, rounds: null, turns: null },
      flags: { dnd5e: { dependents: [] } },
    });
    expect(effects[0].parent).toBeUndefined();
  });
});
