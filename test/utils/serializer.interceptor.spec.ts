import { describe, it, expect } from 'vitest';
import { of, lastValueFrom } from 'rxjs';
import { ResolvePromisesInterceptor } from '../../src/utils/serializer.interceptor';
import { ExecutionContext, CallHandler } from '@nestjs/common';

describe('ResolvePromisesInterceptor', () => {
  let interceptor: ResolvePromisesInterceptor;

  const mockExecutionContext = {} as ExecutionContext;

  function createCallHandler(data: unknown): CallHandler {
    return {
      handle: () => of(data),
    };
  }

  beforeEach(() => {
    interceptor = new ResolvePromisesInterceptor();
  });

  it('should be defined', () => {
    expect(interceptor).toBeDefined();
  });

  it('should pass through primitive values', async () => {
    const handler = createCallHandler('hello');
    const result$ = interceptor.intercept(mockExecutionContext, handler);
    const result = await lastValueFrom(result$);

    expect(result).toBe('hello');
  });

  it('should resolve promises in response data', async () => {
    const handler = createCallHandler({
      name: Promise.resolve('test'),
      value: 42,
    });
    const result$ = interceptor.intercept(mockExecutionContext, handler);
    const result = await lastValueFrom(result$);

    expect(result).toEqual({ name: 'test', value: 42 });
  });

  it('should resolve nested promises', async () => {
    const handler = createCallHandler({
      nested: { deep: Promise.resolve('resolved') },
    });
    const result$ = interceptor.intercept(mockExecutionContext, handler);
    const result = await lastValueFrom(result$);

    expect(result).toEqual({ nested: { deep: 'resolved' } });
  });

  it('should handle null data', async () => {
    const handler = createCallHandler(null);
    const result$ = interceptor.intercept(mockExecutionContext, handler);
    const result = await lastValueFrom(result$);

    expect(result).toBeNull();
  });

  it('should handle array data with promises', async () => {
    const handler = createCallHandler([Promise.resolve(1), Promise.resolve(2)]);
    const result$ = interceptor.intercept(mockExecutionContext, handler);
    const result = await lastValueFrom(result$);

    expect(result).toEqual([1, 2]);
  });
});
