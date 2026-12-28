import { beforeEach, describe, it, expect, vi } from 'vitest';
import { Test, TestingModule } from '@nestjs/testing';
import { ConfigService } from '@nestjs/config';
import { UnauthorizedException } from '@nestjs/common';
import { AnonymousJwtStrategy } from '../../../src/auth/strategies/anonymous-jwt.strategy';
import { AnonymousJwtPayload } from '../../../src/auth/strategies/types/anonymous-jwt-payload.type';

const TEST_SECRET = 'test-jwt-secret-min-32-chars-long';

describe('AnonymousJwtStrategy', () => {
  let strategy: AnonymousJwtStrategy;

  const mockConfigService = {
    getOrThrow: vi.fn((key: string) => {
      if (key === 'auth.secret') return TEST_SECRET;
      throw new Error(`Missing config: ${key}`);
    }),
  };

  beforeEach(async () => {
    vi.clearAllMocks();

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        AnonymousJwtStrategy,
        {
          provide: ConfigService,
          useValue: mockConfigService,
        },
      ],
    }).compile();

    strategy = module.get<AnonymousJwtStrategy>(AnonymousJwtStrategy);
  });

  it('should be defined', () => {
    expect(strategy).toBeDefined();
  });

  describe('JWT validation (validate)', () => {
    it('should return payload when orderUUID is present', () => {
      const payload: AnonymousJwtPayload = {
        orderUUID: 'b1a7c8e2-3f4d-11ee-be56-0242ac120002',
        iat: Math.floor(Date.now() / 1000),
        exp: Math.floor(Date.now() / 1000) + 86400,
      };

      const result = strategy.validate(payload);

      expect(result).toEqual(payload);
      expect(result.orderUUID).toBe(payload.orderUUID);
    });

    it('should throw UnauthorizedException when orderUUID is missing', () => {
      const payload = {
        iat: Math.floor(Date.now() / 1000),
        exp: Math.floor(Date.now() / 1000) + 86400,
      } as unknown as AnonymousJwtPayload;

      expect(() => strategy.validate(payload)).toThrow(UnauthorizedException);
      expect(() => strategy.validate(payload)).toThrow('INVALID_TOKEN');
    });

    it('should throw UnauthorizedException when orderUUID is empty string', () => {
      const payload: AnonymousJwtPayload = {
        orderUUID: '',
        iat: Math.floor(Date.now() / 1000),
        exp: Math.floor(Date.now() / 1000) + 86400,
      };

      expect(() => strategy.validate(payload)).toThrow(UnauthorizedException);
      expect(() => strategy.validate(payload)).toThrow('INVALID_TOKEN');
    });
  });
});
