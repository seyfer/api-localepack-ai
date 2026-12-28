import { describe, it, expect, vi } from 'vitest';
import { UnauthorizedException } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { ConfigService } from '@nestjs/config';
import { JwtRefreshStrategy } from '../../../src/auth/strategies/jwt-refresh.strategy';

describe('JwtRefreshStrategy', () => {
  let strategy: JwtRefreshStrategy;

  beforeEach(async () => {
    vi.clearAllMocks();

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        JwtRefreshStrategy,
        {
          provide: ConfigService,
          useValue: {
            getOrThrow: vi.fn().mockReturnValue('test-refresh-secret'),
          },
        },
      ],
    }).compile();

    strategy = module.get<JwtRefreshStrategy>(JwtRefreshStrategy);
  });

  it('should return payload when sessionId is present', () => {
    const payload = { sessionId: 42, id: 1 };
    expect(strategy.validate(payload as any)).toEqual(payload);
  });

  it('should throw UnauthorizedException when sessionId is missing', () => {
    const payload = { id: 1 } as any;
    expect(() => strategy.validate(payload)).toThrow(UnauthorizedException);
  });

  it('should throw UnauthorizedException when sessionId is null', () => {
    const payload = { sessionId: null, id: 1 } as any;
    expect(() => strategy.validate(payload)).toThrow(UnauthorizedException);
  });

  it('should throw UnauthorizedException when sessionId is zero', () => {
    const payload = { sessionId: 0, id: 1 } as any;
    expect(() => strategy.validate(payload)).toThrow(UnauthorizedException);
  });
});
