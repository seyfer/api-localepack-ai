import { beforeEach, describe, it, expect, vi, afterEach } from 'vitest';
import { Test, TestingModule } from '@nestjs/testing';
import { BadRequestException, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { SupportController } from '../../src/support/support.controller';
import { SupportService } from '../../src/support/support.service';

describe('SupportController', () => {
  let controller: SupportController;

  const mockSupportService = {
    sendSupportRequest: vi.fn(),
  };

  const mockConfigService = {
    get: vi.fn(),
  };

  const originalFetch = globalThis.fetch;

  beforeEach(async () => {
    vi.clearAllMocks();
    // Silence NestJS logger output during tests
    vi.spyOn(Logger.prototype, 'error').mockImplementation(() => {});

    const module: TestingModule = await Test.createTestingModule({
      controllers: [SupportController],
      providers: [
        { provide: SupportService, useValue: mockSupportService },
        { provide: ConfigService, useValue: mockConfigService },
      ],
    }).compile();

    controller = module.get<SupportController>(SupportController);
    mockSupportService.sendSupportRequest.mockResolvedValue(undefined);
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
    delete process.env.RECAPTCHA_SITE_SECRET;
    vi.restoreAllMocks();
  });

  describe('sendSupportRequest — development mode', () => {
    beforeEach(() => {
      mockConfigService.get.mockReturnValue('development');
    });

    it('should skip reCAPTCHA in development mode', async () => {
      const dto = {
        email: 'user@test.com',
        message: 'Help me',
      };

      const result = await controller.sendSupportRequest(dto as any);

      expect(result).toEqual({ success: true });
      expect(mockSupportService.sendSupportRequest).toHaveBeenCalledWith(dto);
    });

    it('should skip reCAPTCHA even without token in development', async () => {
      const dto = {
        email: 'user@test.com',
        message: 'Help me',
        recaptchaToken: undefined,
      };

      const result = await controller.sendSupportRequest(dto as any);
      expect(result).toEqual({ success: true });
    });
  });

  describe('sendSupportRequest — production mode', () => {
    beforeEach(() => {
      mockConfigService.get.mockReturnValue('production');
    });

    it('should throw when recaptchaToken is missing', async () => {
      const dto = {
        email: 'user@test.com',
        message: 'Help me',
      };

      await expect(controller.sendSupportRequest(dto as any)).rejects.toThrow(
        BadRequestException,
      );
      await expect(controller.sendSupportRequest(dto as any)).rejects.toThrow(
        'RECAPTCHA_REQUIRED',
      );
    });

    it('should throw when reCAPTCHA verification fails', async () => {
      process.env.RECAPTCHA_SITE_SECRET = 'test-secret';
      globalThis.fetch = vi.fn().mockResolvedValue({
        json: () => Promise.resolve({ success: false }),
      });

      const dto = {
        email: 'user@test.com',
        message: 'Help me',
        recaptchaToken: 'invalid-token',
      };

      await expect(controller.sendSupportRequest(dto as any)).rejects.toThrow(
        BadRequestException,
      );
      await expect(controller.sendSupportRequest(dto as any)).rejects.toThrow(
        'RECAPTCHA_FAILED',
      );
    });

    it('should succeed when reCAPTCHA is valid', async () => {
      process.env.RECAPTCHA_SITE_SECRET = 'test-secret';
      globalThis.fetch = vi.fn().mockResolvedValue({
        json: () => Promise.resolve({ success: true }),
      });

      const dto = {
        email: 'user@test.com',
        message: 'Help me',
        recaptchaToken: 'valid-token',
      };

      const result = await controller.sendSupportRequest(dto as any);
      expect(result).toEqual({ success: true });
      expect(mockSupportService.sendSupportRequest).toHaveBeenCalledWith(dto);
    });

    it('should return false from verifyRecaptcha when secret is missing', async () => {
      delete process.env.RECAPTCHA_SITE_SECRET;

      const dto = {
        email: 'user@test.com',
        message: 'Help me',
        recaptchaToken: 'some-token',
      };

      // No secret → verifyRecaptcha returns false → BadRequestException
      await expect(controller.sendSupportRequest(dto as any)).rejects.toThrow(
        'RECAPTCHA_FAILED',
      );
    });

    it('should return false from verifyRecaptcha when fetch throws', async () => {
      process.env.RECAPTCHA_SITE_SECRET = 'test-secret';
      globalThis.fetch = vi.fn().mockRejectedValue(new Error('Network error'));

      const dto = {
        email: 'user@test.com',
        message: 'Help me',
        recaptchaToken: 'some-token',
      };

      await expect(controller.sendSupportRequest(dto as any)).rejects.toThrow(
        'RECAPTCHA_FAILED',
      );
    });
  });
});
