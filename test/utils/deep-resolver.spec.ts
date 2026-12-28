import { describe, it, expect } from 'vitest';
import deepResolvePromises from '../../src/utils/deep-resolver';

describe('deepResolvePromises', () => {
  it('should resolve a single promise', async () => {
    const result = await deepResolvePromises(Promise.resolve(42));
    expect(result).toBe(42);
  });

  it('should return primitives as-is', async () => {
    expect(await deepResolvePromises('hello')).toBe('hello');
    expect(await deepResolvePromises(123)).toBe(123);
    expect(await deepResolvePromises(true)).toBe(true);
    expect(await deepResolvePromises(null)).toBeNull();
    expect(await deepResolvePromises(undefined)).toBeUndefined();
  });

  it('should preserve Date instances', async () => {
    const date = new Date('2025-01-01');
    const result = await deepResolvePromises(date);
    expect(result).toBe(date);
    expect(result).toBeInstanceOf(Date);
  });

  it('should resolve promises inside an array', async () => {
    const input = [Promise.resolve(1), Promise.resolve(2), 3];
    const result = await deepResolvePromises(input);
    expect(result).toEqual([1, 2, 3]);
  });

  it('should resolve promises inside a plain object', async () => {
    const input = {
      a: Promise.resolve('alpha'),
      b: Promise.resolve('beta'),
      c: 'gamma',
    };
    const result = await deepResolvePromises(input);
    expect(result).toEqual({ a: 'alpha', b: 'beta', c: 'gamma' });
  });

  it('should resolve deeply nested structures', async () => {
    const input = {
      level1: {
        level2: {
          value: Promise.resolve('deep'),
        },
        arr: [Promise.resolve(1), { nested: Promise.resolve(true) }],
      },
    };
    const result = await deepResolvePromises(input);
    expect(result).toEqual({
      level1: {
        level2: { value: 'deep' },
        arr: [1, { nested: true }],
      },
    });
  });

  it('should handle empty objects and arrays', async () => {
    expect(await deepResolvePromises({})).toEqual({});
    expect(await deepResolvePromises([])).toEqual([]);
  });

  it('should not recurse into Date objects', async () => {
    const input = { created: new Date('2025-06-15') };
    const result = await deepResolvePromises(input);
    expect(result.created).toBeInstanceOf(Date);
    expect(result.created.toISOString()).toBe('2025-06-15T00:00:00.000Z');
  });
});
