import { beforeEach, describe, it, expect, vi } from 'vitest';
import { Test, TestingModule } from '@nestjs/testing';
import { ConfigService } from '@nestjs/config';
import { MailService } from '../../src/mail/mail.service';
import { ResendService } from '../../src/resend/resend.service';

vi.mock('nestjs-i18n', () => ({
  I18nContext: {
    current: vi.fn(),
  },
}));

describe('MailService', () => {
  let service: MailService;
  let mockResendService: { sendMail: ReturnType<typeof vi.fn> };
  let mockConfigService: {
    get: ReturnType<typeof vi.fn>;
    getOrThrow: ReturnType<typeof vi.fn>;
  };

  beforeEach(async () => {
    vi.clearAllMocks();

    const { I18nContext } = await import('nestjs-i18n');
    (I18nContext.current as ReturnType<typeof vi.fn>).mockReturnValue(null);

    mockResendService = { sendMail: vi.fn().mockResolvedValue(undefined) };
    mockConfigService = {
      get: vi.fn((key: string) => {
        const config: Record<string, string> = {
          'app.frontendDomain': 'https://test.localepack.app',
          'app.name': 'LocalePack',
        };
        return config[key];
      }),
      getOrThrow: vi.fn((key: string) => {
        const config: Record<string, string> = {
          'app.frontendDomain': 'https://test.localepack.app',
        };
        const val = config[key];
        if (!val) throw new Error(`Missing: ${key}`);
        return val;
      }),
    };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        MailService,
        { provide: ResendService, useValue: mockResendService },
        { provide: ConfigService, useValue: mockConfigService },
      ],
    }).compile();

    module.useLogger(false);
    service = module.get<MailService>(MailService);
  });

  describe('should be defined', () => {
    it('should be defined', () => {
      expect(service).toBeDefined();
    });
  });

  describe('orderPaymentConfirmation', () => {
    it('should send email with correct template path and context', async () => {
      await service.orderPaymentConfirmation({
        to: 'u@test.com',
        data: { orderUUID: 'ord-1', amount: '29.99' },
      });

      expect(mockResendService.sendMail).toHaveBeenCalledWith(
        expect.objectContaining({
          to: 'u@test.com',
          subject: 'Payment Confirmed - Your Translation Order is Processing',
          context: expect.objectContaining({
            orderUUID: 'ord-1',
            amount: '29.99',
            orderStatusUrl: 'https://test.localepack.app/order/ord-1',
          }),
        }),
      );
    });

    it('should build orderStatusUrl from frontendDomain and orderUUID', async () => {
      await service.orderPaymentConfirmation({
        to: 'u@test.com',
        data: { orderUUID: 'ord-uuid-123', amount: '10.00' },
      });

      const call = mockResendService.sendMail.mock.calls[0][0];
      expect(call.context.orderStatusUrl).toBe(
        'https://test.localepack.app/order/ord-uuid-123',
      );
    });
  });

  describe('translationComplete', () => {
    it('should send email with language count and download URL', async () => {
      await service.translationComplete({
        to: 'u@test.com',
        data: {
          orderUUID: 'ord-1',
          languageCount: 3,
          downloadUrl: 'https://test.localepack.app/order/ord-1/download',
        },
      });

      expect(mockResendService.sendMail).toHaveBeenCalledWith(
        expect.objectContaining({
          to: 'u@test.com',
          subject: 'Your LocalePack Translations Are Ready!',
          context: expect.objectContaining({
            orderUUID: 'ord-1',
            languageCount: 3,
            downloadUrl: 'https://test.localepack.app/order/ord-1/download',
          }),
        }),
      );
    });
  });

  describe('abandonedCartReminder', () => {
    it('should send email with checkout URL and order details', async () => {
      await service.abandonedCartReminder({
        to: 'u@test.com',
        data: {
          orderUUID: 'ord-1',
          languageCount: 5,
          totalPrice: '49.99',
        },
      });

      expect(mockResendService.sendMail).toHaveBeenCalledWith(
        expect.objectContaining({
          to: 'u@test.com',
          subject: 'Complete Your LocalePack Translation Order',
          context: expect.objectContaining({
            orderUUID: 'ord-1',
            languageCount: 5,
            totalPrice: '49.99',
            checkoutUrl: 'https://test.localepack.app/checkout/ord-1',
          }),
        }),
      );
    });
  });

  describe('userSignUp', () => {
    it('should use i18n translations when available', async () => {
      const { I18nContext } = await import('nestjs-i18n');
      (I18nContext.current as ReturnType<typeof vi.fn>).mockReturnValue({
        t: vi.fn().mockImplementation((key: string) => {
          const map: Record<string, string> = {
            'common.confirmEmail': 'Confirm your email',
            'confirm-email.text1': 'Text 1',
            'confirm-email.text2': 'Text 2',
            'confirm-email.text3': 'Text 3',
          };
          return Promise.resolve(map[key] ?? key);
        }),
      });

      await service.userSignUp({
        to: 'u@test.com',
        data: { hash: 'abc123' },
      });

      expect(mockResendService.sendMail).toHaveBeenCalledWith(
        expect.objectContaining({
          to: 'u@test.com',
          subject: 'Confirm your email',
        }),
      );
    });

    it('should fallback to English when i18n is not available', async () => {
      await service.userSignUp({
        to: 'u@test.com',
        data: { hash: 'xyz' },
      });

      expect(mockResendService.sendMail).toHaveBeenCalledWith(
        expect.objectContaining({
          subject: 'Confirm Email',
        }),
      );
    });

    it('should build confirmation URL with hash param', async () => {
      await service.userSignUp({
        to: 'u@test.com',
        data: { hash: 'my-hash-123' },
      });

      const call = mockResendService.sendMail.mock.calls[0][0];
      expect(call.context.url).toContain('/confirm-email');
      expect(call.context.url).toContain('hash=my-hash-123');
    });
  });

  describe('forgotPassword', () => {
    it('should build reset URL with hash and expires params', async () => {
      await service.forgotPassword({
        to: 'u@test.com',
        data: { hash: 'reset-hash', tokenExpires: 1234567890 },
      });

      const call = mockResendService.sendMail.mock.calls[0][0];
      expect(call.context.url).toContain('/password-change');
      expect(call.context.url).toContain('hash=reset-hash');
      expect(call.context.url).toContain('expires=1234567890');
    });
  });

  describe('confirmNewEmail', () => {
    it('should send confirmation email for email change', async () => {
      await service.confirmNewEmail({
        to: 'u@test.com',
        data: { hash: 'new-email-hash' },
      });

      expect(mockResendService.sendMail).toHaveBeenCalledWith(
        expect.objectContaining({
          to: 'u@test.com',
          templatePath: expect.stringContaining('confirm-new-email.hbs'),
        }),
      );
    });

    it('should use i18n translations when available', async () => {
      const { I18nContext } = await import('nestjs-i18n');
      (I18nContext.current as ReturnType<typeof vi.fn>).mockReturnValue({
        t: vi.fn().mockImplementation((key: string) => {
          const map: Record<string, string> = {
            'common.confirmEmail': 'Confirm Email Change',
            'confirm-new-email.text1': 'New email text 1',
            'confirm-new-email.text2': 'New email text 2',
            'confirm-new-email.text3': 'New email text 3',
          };
          return Promise.resolve(map[key] ?? key);
        }),
      });

      await service.confirmNewEmail({
        to: 'u@test.com',
        data: { hash: 'abc' },
      });

      expect(mockResendService.sendMail).toHaveBeenCalledWith(
        expect.objectContaining({
          to: 'u@test.com',
          subject: 'Confirm Email Change',
          context: expect.objectContaining({
            title: 'Confirm Email Change',
            text1: 'New email text 1',
            text2: 'New email text 2',
            text3: 'New email text 3',
          }),
        }),
      );
    });
  });

  describe('orderRefundConfirmation', () => {
    it('should send refund email with correct template and context', async () => {
      await service.orderRefundConfirmation({
        to: 'u@test.com',
        data: { orderUUID: 'ord-refund-1', amount: '49.99' },
      });

      expect(mockResendService.sendMail).toHaveBeenCalledWith(
        expect.objectContaining({
          to: 'u@test.com',
          subject:
            'Refund Confirmed - Your Translation Order Has Been Refunded',
          templatePath: expect.stringContaining('order-refund.hbs'),
          context: expect.objectContaining({
            title: 'Refund Confirmed',
            app_name: 'LocalePack',
            orderUUID: 'ord-refund-1',
            amount: '49.99',
            orderStatusUrl: 'https://test.localepack.app/order/ord-refund-1',
          }),
        }),
      );
    });

    it('should build orderStatusUrl from frontendDomain and orderUUID', async () => {
      await service.orderRefundConfirmation({
        to: 'u@test.com',
        data: { orderUUID: 'refund-uuid-456', amount: '10.00' },
      });

      const call = mockResendService.sendMail.mock.calls[0][0];
      expect(call.context.orderStatusUrl).toBe(
        'https://test.localepack.app/order/refund-uuid-456',
      );
    });
  });
});
