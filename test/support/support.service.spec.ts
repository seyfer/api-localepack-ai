import { beforeEach, describe, it, expect, vi } from 'vitest';
import { Test, TestingModule } from '@nestjs/testing';
import { SupportService } from '../../src/support/support.service';
import { ResendService } from '../../src/resend/resend.service';

describe('SupportService', () => {
  let service: SupportService;

  const mockResendService = {
    sendMail: vi.fn(),
  };

  beforeEach(async () => {
    vi.clearAllMocks();

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        SupportService,
        { provide: ResendService, useValue: mockResendService },
      ],
    }).compile();

    service = module.get<SupportService>(SupportService);
    mockResendService.sendMail.mockResolvedValue(undefined);
  });

  describe('sendSupportRequest', () => {
    it('should send email with orderId in subject', async () => {
      await service.sendSupportRequest({
        name: 'John Doe',
        email: 'john@test.com',
        orderId: 'ORD-123',
        message: 'Need help with my order',
      });

      expect(mockResendService.sendMail).toHaveBeenCalledWith(
        expect.objectContaining({
          to: 'support@localepack.dev',
          subject: '[Support] Order ORD-123 — from john@test.com',
        }),
      );
    });

    it('should send email without orderId in subject', async () => {
      await service.sendSupportRequest({
        email: 'jane@test.com',
        message: 'General question',
      });

      expect(mockResendService.sendMail).toHaveBeenCalledWith(
        expect.objectContaining({
          subject: '[Support] New request from jane@test.com',
        }),
      );
    });

    it('should include HTML body with escaped content', async () => {
      await service.sendSupportRequest({
        name: '<script>alert("xss")</script>',
        email: 'user@test.com',
        message: 'Test <b>bold</b> & "quotes"',
      });

      const call = mockResendService.sendMail.mock.calls[0][0];
      expect(call.html).toContain('&lt;script&gt;');
      expect(call.html).toContain('&amp;');
      expect(call.html).toContain('&quot;');
      expect(call.html).not.toContain('<script>');
    });

    it('should convert newlines to <br /> in HTML body', async () => {
      await service.sendSupportRequest({
        email: 'user@test.com',
        message: 'Line 1\nLine 2\nLine 3',
      });

      const call = mockResendService.sendMail.mock.calls[0][0];
      expect(call.html).toContain('<br />');
    });

    it('should include plain text fallback', async () => {
      await service.sendSupportRequest({
        name: 'John',
        email: 'john@test.com',
        orderId: 'ORD-1',
        message: 'Plain text message',
      });

      const call = mockResendService.sendMail.mock.calls[0][0];
      expect(call.text).toContain('Plain text message');
      expect(call.text).toContain('John');
      expect(call.text).toContain('Order ID: ORD-1');
    });

    it('should use "Not provided" when name is missing', async () => {
      await service.sendSupportRequest({
        email: 'anon@test.com',
        message: 'No name',
      });

      const call = mockResendService.sendMail.mock.calls[0][0];
      expect(call.html).toContain('Not provided');
      expect(call.text).toContain('Not provided');
    });

    it('should exclude orderId line when not provided', async () => {
      await service.sendSupportRequest({
        email: 'user@test.com',
        message: 'No order',
      });

      const call = mockResendService.sendMail.mock.calls[0][0];
      expect(call.text).not.toContain('Order ID:');
    });
  });
});
