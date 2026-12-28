import { Injectable } from '@nestjs/common';

export interface ExtractedString {
  key: string;
  value: string;
}

/**
 * Handles flattening and unflattening of nested JSON objects.
 * Used to process next-intl and similar nested JSON i18n formats.
 */
@Injectable()
export class NestedJsonHandlerService {
  /**
   * Flatten a nested object into dot-notation key-value pairs.
   * { a: { b: 'hello' } } → { 'a.b': 'hello' }
   */
  flatten(obj: Record<string, unknown>, prefix = ''): Record<string, string> {
    const result: Record<string, string> = {};

    for (const [key, value] of Object.entries(obj)) {
      const fullKey = prefix ? `${prefix}.${key}` : key;

      if (typeof value === 'string') {
        result[fullKey] = value;
      } else if (
        typeof value === 'object' &&
        value !== null &&
        !Array.isArray(value)
      ) {
        const nested = this.flatten(value as Record<string, unknown>, fullKey);
        Object.assign(result, nested);
      } else if (value !== null && value !== undefined) {
        // Coerce other primitives to string
        result[fullKey] = String(value);
      }
    }

    return result;
  }

  /**
   * Unflatten dot-notation key-value pairs back into a nested object.
   * { 'a.b': 'hello' } → { a: { b: 'hello' } }
   */
  unflatten(flat: Record<string, string>): Record<string, unknown> {
    const result: Record<string, unknown> = {};

    for (const [key, value] of Object.entries(flat)) {
      const parts = key.split('.');
      let current = result;

      for (let i = 0; i < parts.length - 1; i++) {
        const part = parts[i];
        if (typeof current[part] !== 'object' || current[part] === null) {
          current[part] = {};
        }
        current = current[part] as Record<string, unknown>;
      }

      current[parts[parts.length - 1]] = value;
    }

    return result;
  }

  /**
   * Get the maximum nesting depth of an object.
   */
  getDepth(obj: unknown, current = 0): number {
    if (typeof obj !== 'object' || obj === null || Array.isArray(obj)) {
      return current;
    }
    const values = Object.values(obj as Record<string, unknown>);
    if (values.length === 0) return current;
    return Math.max(...values.map((v) => this.getDepth(v, current + 1)));
  }

  /**
   * Extract all leaf string values with their dot-notation keys.
   */
  extractStrings(obj: Record<string, unknown>): ExtractedString[] {
    const flat = this.flatten(obj);
    return Object.entries(flat).map(([key, value]) => ({ key, value }));
  }

  /**
   * Rebuild the original nested structure, replacing leaf values with translations.
   * Non-translated keys fall back to the original value.
   */
  rebuildFromTranslations(
    original: Record<string, unknown>,
    translations: Record<string, string>,
  ): Record<string, unknown> {
    const originalFlat = this.flatten(original);
    const merged: Record<string, string> = {};

    for (const [key, originalValue] of Object.entries(originalFlat)) {
      merged[key] = translations[key] ?? originalValue;
    }

    return this.unflatten(merged);
  }
}
