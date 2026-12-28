import { describe, it, expect } from 'vitest';
import { AnonymousStrategy } from '../../../src/auth/strategies/anonymous.strategy';

describe('AnonymousStrategy', () => {
  let strategy: AnonymousStrategy;

  beforeEach(() => {
    strategy = new AnonymousStrategy();
  });

  it('should be defined', () => {
    expect(strategy).toBeDefined();
  });

  describe('validate', () => {
    it('should return the request object', () => {
      const mockPayload = {};
      const mockRequest = { headers: {}, url: '/test' };

      const result = strategy.validate(mockPayload, mockRequest);

      expect(result).toBe(mockRequest);
    });

    it('should return the request regardless of payload value', () => {
      const mockRequest = { id: 'req-123' };

      expect(strategy.validate(null, mockRequest)).toBe(mockRequest);
      expect(strategy.validate(undefined, mockRequest)).toBe(mockRequest);
      expect(strategy.validate('some-payload', mockRequest)).toBe(mockRequest);
    });

    it('should return undefined when request is undefined', () => {
      const result = strategy.validate({}, undefined);

      expect(result).toBeUndefined();
    });
  });
});
