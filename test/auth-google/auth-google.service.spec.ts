import { beforeEach, describe, it, expect, vi } from 'vitest';
import { Test, TestingModule } from '@nestjs/testing';
import { HttpStatus, UnprocessableEntityException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { AuthGoogleService } from '../../src/auth-google/auth-google.service';

/* ------------------------------------------------------------------ */
/*  Mock google-auth-library                                           */
/* ------------------------------------------------------------------ */
const mockVerifyIdToken = vi.fn();

vi.mock('google-auth-library', () => ({
  OAuth2Client: vi.fn().mockImplementation(() => ({
    verifyIdToken: mockVerifyIdToken,
  })),
}));

describe('AuthGoogleService', () => {
  let service: AuthGoogleService;

  const mockConfigService = {
    get: vi.fn((key: string) => {
      if (key === 'google.clientId') return 'test-client-id';
      if (key === 'google.clientSecret') return 'test-client-secret';
      return '';
    }),
    getOrThrow: vi.fn((key: string) => {
      if (key === 'google.clientId') return 'test-client-id';
      return '';
    }),
  };

  beforeEach(async () => {
    vi.clearAllMocks();

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        AuthGoogleService,
        { provide: ConfigService, useValue: mockConfigService },
      ],
    }).compile();

    service = module.get<AuthGoogleService>(AuthGoogleService);
  });

  describe('getProfileByToken', () => {
    it('should return social profile on success', async () => {
      mockVerifyIdToken.mockResolvedValue({
        getPayload: () => ({
          sub: 'google-user-123',
          email: 'user@gmail.com',
          given_name: 'John',
          family_name: 'Doe',
        }),
      });

      const result = await service.getProfileByToken({
        idToken: 'valid-id-token',
      });

      expect(result).toEqual({
        id: 'google-user-123',
        email: 'user@gmail.com',
        firstName: 'John',
        lastName: 'Doe',
      });

      expect(mockVerifyIdToken).toHaveBeenCalledWith({
        idToken: 'valid-id-token',
        audience: ['test-client-id'],
      });
    });

    it('should throw UnprocessableEntityException when payload is null', async () => {
      mockVerifyIdToken.mockResolvedValue({
        getPayload: () => null,
      });

      await expect(
        service.getProfileByToken({ idToken: 'bad-token' }),
      ).rejects.toThrow(UnprocessableEntityException);

      try {
        await service.getProfileByToken({ idToken: 'bad-token' });
      } catch (e) {
        expect(e.getStatus()).toBe(HttpStatus.UNPROCESSABLE_ENTITY);
        expect(e.getResponse()).toEqual({
          status: HttpStatus.UNPROCESSABLE_ENTITY,
          errors: { user: 'wrongToken' },
        });
      }
    });

    it('should propagate verifyIdToken errors', async () => {
      mockVerifyIdToken.mockRejectedValue(new Error('Token expired'));

      await expect(
        service.getProfileByToken({ idToken: 'expired-token' }),
      ).rejects.toThrow('Token expired');
    });

    it('should handle missing optional profile fields', async () => {
      mockVerifyIdToken.mockResolvedValue({
        getPayload: () => ({
          sub: 'google-user-456',
          email: 'minimal@gmail.com',
          // given_name and family_name are absent
        }),
      });

      const result = await service.getProfileByToken({
        idToken: 'minimal-token',
      });

      expect(result).toEqual({
        id: 'google-user-456',
        email: 'minimal@gmail.com',
        firstName: undefined,
        lastName: undefined,
      });
    });
  });
});
