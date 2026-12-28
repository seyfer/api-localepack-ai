import { vi } from 'vitest';

/**
 * Build a mock ConfigService that resolves keys from a flat map.
 * Both `get` and `getOrThrow` are supported.
 */
export function createMockConfigService(
  values: Record<string, string | number | boolean> = {},
) {
  return {
    get: vi.fn((key: string) => values[key]),
    getOrThrow: vi.fn((key: string) => {
      const value = values[key];
      if (value === undefined) throw new Error(`Missing config: ${key}`);
      return value;
    }),
  };
}
