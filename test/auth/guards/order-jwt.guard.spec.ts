import { beforeEach, describe, it, expect } from 'vitest';
import { UnauthorizedException } from '@nestjs/common';
import { OrderJwtGuard } from '../../../src/auth/guards/order-jwt.guard';

const makeRequest = (
  params: Record<string, string> = {},
  body: Record<string, unknown> = {},
) => ({
  params,
  body,
  orderUUID: undefined as string | undefined,
});

const makeContext = (request: ReturnType<typeof makeRequest>) =>
  ({
    switchToHttp: () => ({ getRequest: () => request }),
  }) as any;

describe('OrderJwtGuard', () => {
  let guard: OrderJwtGuard;

  beforeEach(() => {
    guard = new OrderJwtGuard();
  });

  describe('should be defined', () => {
    it('should be defined', () => {
      expect(guard).toBeDefined();
    });
  });

  describe('handleRequest', () => {
    const user = { orderUUID: 'ord-123' };

    it('should return user when token UUID matches param UUID', () => {
      const request = makeRequest({ uuid: 'ord-123' }, {});
      const context = makeContext(request);
      const result = guard.handleRequest(null, user, null, context);
      expect(result).toBe(user);
      expect(request.orderUUID).toBe('ord-123');
    });

    it('should return user when token UUID matches body orderUUID', () => {
      const request = makeRequest({}, { orderUUID: 'ord-123' });
      const context = makeContext(request);
      const result = guard.handleRequest(null, user, null, context);
      expect(result).toBe(user);
      expect(request.orderUUID).toBe('ord-123');
    });

    it('should attach tokenUUID to request.orderUUID', () => {
      const request = makeRequest({ uuid: 'ord-123' }, {});
      const context = makeContext(request);
      guard.handleRequest(null, user, null, context);
      expect(request.orderUUID).toBe('ord-123');
    });

    it('should throw UnauthorizedException when param UUID mismatches token', () => {
      const request = makeRequest({ uuid: 'other-order' }, {});
      const context = makeContext(request);
      expect(() => guard.handleRequest(null, user, null, context)).toThrow(
        UnauthorizedException,
      );
      expect(() => guard.handleRequest(null, user, null, context)).toThrow(
        'TOKEN_NOT_AUTHORIZED',
      );
    });

    it('should throw UnauthorizedException when body orderUUID mismatches token', () => {
      const request = makeRequest({}, { orderUUID: 'other-order' });
      const context = makeContext(request);
      expect(() => guard.handleRequest(null, user, null, context)).toThrow(
        UnauthorizedException,
      );
    });

    it('should throw UnauthorizedException when user is falsy', () => {
      const request = makeRequest({}, {});
      const context = makeContext(request);
      expect(() => guard.handleRequest(null, false, null, context)).toThrow(
        UnauthorizedException,
      );
    });

    it('should allow request when no UUID in params or body (unscoped)', () => {
      const request = makeRequest({}, {});
      const context = makeContext(request);
      const result = guard.handleRequest(null, user, null, context);
      expect(result).toBe(user);
      expect(request.orderUUID).toBe('ord-123');
    });
  });
});
