import { MODULE_ID } from './constants.js';

/**
 * JSON serializer that preserves Set/Map contents (e.g. dnd5e spell properties)
 * and skips deprecated accessor properties that trigger Foundry warnings.
 */
export function safeJSONStringify(obj: unknown): string {
  try {
    return JSON.stringify(obj, (key, value) => {
      if (value instanceof Set) {
        return Array.from(value);
      }
      if (value instanceof Map) {
        return Object.fromEntries(value);
      }
      // Skip deprecated properties during JSON serialization
      if (key === 'save' && typeof value === 'object' && value !== null) {
        return undefined;
      }
      return value;
    });
  } catch (error) {
    console.warn(`[${MODULE_ID}] JSON stringify failed, using fallback:`, error);
    return '{}';
  }
}

function isSensitiveOrProblematicField(key: string): boolean {
  const sensitiveKeys = [
    'password',
    'token',
    'secret',
    'key',
    'auth',
    'credential',
    'session',
    'cookie',
    'private',
  ];

  const problematicKeys = [
    'parent',
    '_parent',
    'collection',
    'apps',
    'document',
    '_document',
    'constructor',
    'prototype',
    '__proto__',
    'valueOf',
    'toString',
    // dnd5e item leveling metadata; full of cycles back to the actor and other items.
    // Not gameplay-relevant for LLM consumers.
    'advancement',
  ];

  const deprecatedKeys = ['save'];

  return (
    sensitiveKeys.includes(key) || problematicKeys.includes(key) || deprecatedKeys.includes(key)
  );
}

/**
 * Remove sensitive fields from data object with circular reference protection.
 * Returns a sanitized copy instead of modifying the original.
 */
export function removeSensitiveFields(
  obj: any,
  visited: WeakSet<object> = new WeakSet(),
  depth: number = 0
): any {
  if (obj === null || typeof obj !== 'object') {
    return obj;
  }

  if (obj instanceof Set) {
    return Array.from(obj).map(item => removeSensitiveFields(item, visited, depth + 1));
  }

  if (obj instanceof Map) {
    const mapResult: Record<string, any> = {};
    for (const [mapKey, mapValue] of obj.entries()) {
      mapResult[String(mapKey)] = removeSensitiveFields(mapValue, visited, depth + 1);
    }
    return mapResult;
  }

  if (depth > 50) {
    console.warn(`[${MODULE_ID}] Sanitization depth limit reached at depth ${depth}`);
    return '[Max depth reached]';
  }

  if (visited.has(obj)) {
    return '[Circular Reference]';
  }

  visited.add(obj);

  try {
    if (Array.isArray(obj)) {
      return obj.map(item => removeSensitiveFields(item, visited, depth + 1));
    }

    const sanitized: Record<string, any> = {};
    const keys = Object.keys(obj);

    const DEPRECATED_DND5E_SENSE_KEYS = ['darkvision', 'blindsight', 'tremorsense', 'truesight'];
    const isDnd5eSensesShape =
      keys.includes('ranges') && keys.some(k => DEPRECATED_DND5E_SENSE_KEYS.includes(k));

    for (const key of keys) {
      if (isSensitiveOrProblematicField(key)) {
        continue;
      }

      if (key.startsWith('_') && key !== '_id') {
        continue;
      }

      if (isDnd5eSensesShape && DEPRECATED_DND5E_SENSE_KEYS.includes(key)) {
        continue;
      }

      sanitized[key] = removeSensitiveFields((obj as any)[key], visited, depth + 1);
    }

    return sanitized;
  } catch (error) {
    console.warn(`[${MODULE_ID}] Error during sanitization at depth ${depth}:`, error);
    return '[Sanitization failed]';
  }
}

/**
 * Sanitize data to remove sensitive information and make it JSON-safe.
 */
export function sanitizeData(data: any): any {
  if (data === null || data === undefined) {
    return data;
  }

  if (typeof data !== 'object') {
    return data;
  }

  try {
    const sanitized = removeSensitiveFields(data);
    const jsonString = safeJSONStringify(sanitized);
    return JSON.parse(jsonString);
  } catch (error) {
    console.warn(`[${MODULE_ID}] Failed to sanitize data:`, error);
    return {};
  }
}

/**
 * Serialize item system data from stored source (toObject) so activities,
 * Set-backed fields (e.g. dnd5e properties), and other DataModel fields
 * round-trip through JSON sanitization.
 */
export function sanitizeItemSystem(item: Item | Record<string, any>): any {
  const itemAny = item as any;
  const systemData = itemAny.toObject?.()?.system ?? itemAny._source?.system ?? itemAny.system;
  return sanitizeData(systemData);
}
