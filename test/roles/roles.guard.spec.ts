import { beforeEach, describe, it, expect, vi } from 'vitest';
import { Reflector } from '@nestjs/core';
import { ExecutionContext } from '@nestjs/common';
import { RolesGuard } from '../../src/roles/roles.guard';

describe('RolesGuard', () => {
  let guard: RolesGuard;
  let reflector: Reflector;

  const createMockContext = (user?: any): ExecutionContext =>
    ({
      getClass: vi.fn(),
      getHandler: vi.fn(),
      switchToHttp: () => ({
        getRequest: () => ({ user }),
      }),
    }) as unknown as ExecutionContext;

  beforeEach(() => {
    reflector = new Reflector();
    guard = new RolesGuard(reflector);
  });

  it('should return true when no roles are defined', () => {
    vi.spyOn(reflector, 'getAllAndOverride').mockReturnValue([]);

    const context = createMockContext({ role: { id: 1 } });
    expect(guard.canActivate(context)).toBe(true);
  });

  it('should return true when user role matches', () => {
    vi.spyOn(reflector, 'getAllAndOverride').mockReturnValue([1, 2]);

    const context = createMockContext({ role: { id: 1 } });
    expect(guard.canActivate(context)).toBe(true);
  });

  it('should return true when role matches as string', () => {
    vi.spyOn(reflector, 'getAllAndOverride').mockReturnValue(['1', '2']);

    const context = createMockContext({ role: { id: 1 } });
    expect(guard.canActivate(context)).toBe(true);
  });

  it('should return false when user role does not match', () => {
    vi.spyOn(reflector, 'getAllAndOverride').mockReturnValue([2, 3]);

    const context = createMockContext({ role: { id: 1 } });
    expect(guard.canActivate(context)).toBe(false);
  });

  it('should return false when user has no role', () => {
    vi.spyOn(reflector, 'getAllAndOverride').mockReturnValue([1]);

    const context = createMockContext({ role: undefined });
    expect(guard.canActivate(context)).toBe(false);
  });

  it('should return false when user is undefined', () => {
    vi.spyOn(reflector, 'getAllAndOverride').mockReturnValue([1]);

    const context = createMockContext(undefined);
    expect(guard.canActivate(context)).toBe(false);
  });

  it('should compare roles using String conversion', () => {
    // Role defined as number, user role is string-like number
    vi.spyOn(reflector, 'getAllAndOverride').mockReturnValue([42]);

    const context = createMockContext({ role: { id: 42 } });
    expect(guard.canActivate(context)).toBe(true);
  });
});
