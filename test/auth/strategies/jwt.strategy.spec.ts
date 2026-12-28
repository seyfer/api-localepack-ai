import { describe, it, expect, vi } from 'vitest';
import { UnauthorizedException } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { ConfigService } from '@nestjs/config';
import { JwtStrategy } from '../../../src/auth/strategies/jwt.strategy';

describe('JwtStrategy', () => {
  let strategy: JwtStrategy;

  beforeEach(async () => {
    vi.clearAllMocks();

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        JwtStrategy,
        {
          provide: ConfigService,
          useValue: {
            getOrThrow: vi.fn().mockReturnValue('test-jwt-secret'),
          },
        },
      ],
    }).compile();

    strategy = module.get<JwtStrategy>(JwtStrategy);
  });

  it('should return payload when id is present', () => {
    const payload = { id: 1, role: { id: 1 } };
    expect(strategy.validate(payload as any)).toEqual(payload);
  });

  it('should throw UnauthorizedException when id is missing', () => {
    const payload = { role: { id: 1 } } as any;
    expect(() => strategy.validate(payload)).toThrow(UnauthorizedException);
  });

  it('should throw UnauthorizedException when id is null', () => {
    const payload = { id: null, role: { id: 1 } } as any;
    expect(() => strategy.validate(payload)).toThrow(UnauthorizedException);
  });

  it('should throw UnauthorizedException when id is zero', () => {
    const payload = { id: 0, role: { id: 1 } } as any;
    expect(() => strategy.validate(payload)).toThrow(UnauthorizedException);
  });
});
