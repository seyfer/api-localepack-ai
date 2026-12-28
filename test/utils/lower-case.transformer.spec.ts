import { describe, it, expect } from 'vitest';
import { lowerCaseTransformer } from '../../src/utils/transformers/lower-case.transformer';
import { TransformFnParams } from 'class-transformer/types/interfaces';

function makeParams(value: unknown): TransformFnParams {
  return {
    value,
    key: 'field',
    obj: {},
    type: 0,
    options: {},
  } as TransformFnParams;
}

describe('lowerCaseTransformer', () => {
  it('should lowercase an uppercase string', () => {
    expect(lowerCaseTransformer(makeParams('HELLO'))).toBe('hello');
  });

  it('should lowercase a mixed-case string', () => {
    expect(lowerCaseTransformer(makeParams('HeLLo WoRLd'))).toBe('hello world');
  });

  it('should return an already-lowercase string unchanged', () => {
    expect(lowerCaseTransformer(makeParams('hello'))).toBe('hello');
  });

  it('should trim whitespace', () => {
    expect(lowerCaseTransformer(makeParams('  HELLO  '))).toBe('hello');
  });

  it('should return undefined for null', () => {
    expect(lowerCaseTransformer(makeParams(null))).toBeUndefined();
  });

  it('should return undefined for undefined', () => {
    expect(lowerCaseTransformer(makeParams(undefined))).toBeUndefined();
  });

  it('should handle an empty string', () => {
    expect(lowerCaseTransformer(makeParams(''))).toBe('');
  });
});
