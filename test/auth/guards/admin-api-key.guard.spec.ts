import { beforeEach, describe, it, expect, vi } from 'vitest';
import { Test } from '@nestjs/testing';
import { ConfigService } from '@nestjs/config';
import { UnauthorizedException } from '@nestjs/common';
import { AdminApiKeyGuard } from '../../../src/auth/guards/admin-api-key.guard';

const makeContext = (apiKey?: string) =>
  ({
    switchToHttp: () => ({
      getRequest: () => ({
        headers: apiKey !== undefined ? { 'x-admin-api-key': apiKey } : {},
      }),
    }),
  }) as any;

describe('AdminApiKeyGuard', () => {
  let guard: AdminApiKeyGuard;
  let mockConfigService: { get: ReturnType<typeof vi.fn> };

  beforeEach(async () => {
    vi.clearAllMocks();

    mockConfigService = {
      get: vi.fn().mockReturnValue('test-admin-key'),
    };

    const module = await Test.createTestingModule({
      providers: [
        AdminApiKeyGuard,
        { provide: ConfigService, useValue: mockConfigService },
      ],
    }).compile();

    guard = module.get<AdminApiKeyGuard>(AdminApiKeyGuard);
  });

  describe('should be defined', () => {
    it('should be defined', () => {
      expect(guard).toBeDefined();
    });
  });

  describe('canActivate', () => {
    it('should return true when valid API key is provided', () => {
      const context = makeContext('test-admin-key');
      expect(guard.canActivate(context)).toBe(true);
    });

    it('should throw UnauthorizedException when API key is missing', () => {
      const context = makeContext();
      expect(() => guard.canActivate(context)).toThrow(UnauthorizedException);
      expect(() => guard.canActivate(context)).toThrow('INVALID_ADMIN_KEY');
    });

    it('should throw UnauthorizedException when API key is wrong', () => {
      const context = makeContext('wrong-key');
      expect(() => guard.canActivate(context)).toThrow(UnauthorizedException);
      expect(() => guard.canActivate(context)).toThrow('INVALID_ADMIN_KEY');
    });

    it('should throw UnauthorizedException when admin key is not configured', () => {
      mockConfigService.get.mockReturnValue(undefined);
      const context = makeContext('test-admin-key');
      expect(() => guard.canActivate(context)).toThrow(UnauthorizedException);
      expect(() => guard.canActivate(context)).toThrow(
        'ADMIN_KEY_NOT_CONFIGURED',
      );
    });

    it('should read key from x-admin-api-key header', () => {
      const context = makeContext('test-admin-key');
      guard.canActivate(context);
      expect(mockConfigService.get).toHaveBeenCalledWith(
        'app.adminApiKey',
        expect.any(Object),
      );
    });
  });
});
