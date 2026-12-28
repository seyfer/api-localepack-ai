import { beforeEach, describe, it, expect, vi } from 'vitest';
import { Test, TestingModule } from '@nestjs/testing';
import { JwtModule, JwtService } from '@nestjs/jwt';
import { ConfigService } from '@nestjs/config';
import { AnonymousSessionService } from '../../src/session/anonymous-session.service';

const TEST_SECRET = 'test-jwt-secret-min-32-chars-long';
const TEST_ORDER_UUID = 'b1a7c8e2-3f4d-11ee-be56-0242ac120002';

describe('AnonymousSessionService', () => {
  let service: AnonymousSessionService;
  let jwtService: JwtService;

  const mockConfigService = {
    get: vi.fn((key: string) => {
      const config: Record<string, string> = {
        'auth.secret': TEST_SECRET,
        'auth.expires': '24h',
      };
      return config[key];
    }),
    getOrThrow: vi.fn((key: string) => {
      const config: Record<string, string> = {
        'auth.secret': TEST_SECRET,
        'auth.expires': '24h',
      };
      const value = config[key];
      if (value === undefined) throw new Error(`Missing config: ${key}`);
      return value;
    }),
  };

  beforeEach(async () => {
    vi.clearAllMocks();

    const module: TestingModule = await Test.createTestingModule({
      imports: [
        JwtModule.register({
          secret: TEST_SECRET,
          signOptions: { expiresIn: '24h' },
        }),
      ],
      providers: [
        AnonymousSessionService,
        {
          provide: ConfigService,
          useValue: mockConfigService,
        },
      ],
    }).compile();

    service = module.get<AnonymousSessionService>(AnonymousSessionService);
    jwtService = module.get<JwtService>(JwtService);
  });

  it('should be defined', () => {
    expect(service).toBeDefined();
  });

  describe('JWT generation', () => {
    it('should return a non-empty JWT token', async () => {
      const result = await service.createAnonymousSession(TEST_ORDER_UUID);

      expect(result.token).toBeDefined();
      expect(typeof result.token).toBe('string');
      expect(result.token.length).toBeGreaterThan(0);
      expect(result.token.split('.')).toHaveLength(3);
    });

    it('should return orderUUID and expiresAt in response', async () => {
      const result = await service.createAnonymousSession(TEST_ORDER_UUID);

      expect(result.orderUUID).toBe(TEST_ORDER_UUID);
      expect(result.expiresAt).toBeDefined();
      expect(() => new Date(result.expiresAt).toISOString()).not.toThrow();
      expect(result.expiresAt).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}/);
    });

    it('should encode orderUUID in JWT payload', async () => {
      const result = await service.createAnonymousSession(TEST_ORDER_UUID);
      const decoded = jwtService.decode(result.token) as {
        orderUUID?: string;
        iat?: number;
        exp?: number;
      };

      expect(decoded).toBeDefined();
      expect(decoded.orderUUID).toBe(TEST_ORDER_UUID);
      expect(decoded.iat).toBeDefined();
      expect(decoded.exp).toBeDefined();
      expect(decoded.exp).toBeGreaterThan(decoded.iat ?? 0);
    });

    it('should set expiresAt from JWT exp claim', async () => {
      const result = await service.createAnonymousSession(TEST_ORDER_UUID);
      const decoded = jwtService.decode(result.token) as { exp: number };

      const expectedExpiresAt = new Date(decoded.exp * 1000).toISOString();
      expect(result.expiresAt).toBe(expectedExpiresAt);
    });

    it('should produce different tokens for different orderUUIDs', async () => {
      const result1 = await service.createAnonymousSession(TEST_ORDER_UUID);
      const result2 = await service.createAnonymousSession(
        'a2b3c4d5-6e7f-89ab-cdef-012345678901',
      );

      expect(result1.token).not.toBe(result2.token);
      expect(result1.orderUUID).not.toBe(result2.orderUUID);
    });
  });

  describe('JWT validation (round-trip)', () => {
    it('should produce a token that verifies with the same secret', async () => {
      const result = await service.createAnonymousSession(TEST_ORDER_UUID);

      const payload = await jwtService.verifyAsync(result.token, {
        secret: TEST_SECRET,
      });

      expect(payload.orderUUID).toBe(TEST_ORDER_UUID);
      expect(payload.iat).toBeDefined();
      expect(payload.exp).toBeDefined();
    });

    it('should reject verification with wrong secret', async () => {
      const result = await service.createAnonymousSession(TEST_ORDER_UUID);

      await expect(
        jwtService.verifyAsync(result.token, {
          secret: 'wrong-secret',
        }),
      ).rejects.toThrow();
    });
  });
});
