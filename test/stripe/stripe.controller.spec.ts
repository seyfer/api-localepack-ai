import { beforeEach, afterEach, describe, it, expect, vi } from 'vitest';
import { Test, TestingModule } from '@nestjs/testing';
import { BadRequestException, Logger } from '@nestjs/common';
import { StripeController } from '../../src/stripe/stripe.controller';
import { StripeService } from '../../src/stripe/stripe.service';

describe('StripeController', () => {
  let controller: StripeController;

  const mockStripeService = {
    constructEvent: vi.fn(),
    handleWebhookEvent: vi.fn(),
  };

  beforeEach(async () => {
    vi.clearAllMocks();
    // Silence NestJS logger output during tests
    vi.spyOn(Logger.prototype, 'error').mockImplementation(() => {});

    const module: TestingModule = await Test.createTestingModule({
      controllers: [StripeController],
      providers: [{ provide: StripeService, useValue: mockStripeService }],
    }).compile();

    controller = module.get<StripeController>(StripeController);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  describe('handleWebhook', () => {
    const signature = 'whsec_test_signature';
    const rawBody = Buffer.from('raw-webhook-body');
    const mockRequest = { rawBody } as any;

    it('should throw when stripe-signature header is missing', async () => {
      await expect(controller.handleWebhook('', mockRequest)).rejects.toThrow(
        BadRequestException,
      );
      await expect(controller.handleWebhook('', mockRequest)).rejects.toThrow(
        'MISSING_STRIPE_SIGNATURE',
      );
    });

    it('should throw when rawBody is missing', async () => {
      const reqWithoutBody = { rawBody: undefined } as any;

      await expect(
        controller.handleWebhook(signature, reqWithoutBody),
      ).rejects.toThrow(BadRequestException);
      await expect(
        controller.handleWebhook(signature, reqWithoutBody),
      ).rejects.toThrow('MISSING_RAW_BODY');
    });

    it('should process webhook event and return { received: true }', async () => {
      const event = { type: 'checkout.session.completed', id: 'evt_1' };
      mockStripeService.constructEvent.mockReturnValue(event);
      mockStripeService.handleWebhookEvent.mockResolvedValue(undefined);

      const result = await controller.handleWebhook(signature, mockRequest);

      expect(result).toEqual({ received: true });
      expect(mockStripeService.constructEvent).toHaveBeenCalledWith(
        rawBody,
        signature,
      );
      expect(mockStripeService.handleWebhookEvent).toHaveBeenCalledWith(event);
    });

    it('should throw BadRequestException when constructEvent throws', async () => {
      mockStripeService.constructEvent.mockImplementation(() => {
        throw new Error('Invalid signature');
      });

      await expect(
        controller.handleWebhook(signature, mockRequest),
      ).rejects.toThrow(BadRequestException);
      await expect(
        controller.handleWebhook(signature, mockRequest),
      ).rejects.toThrow('WEBHOOK_PROCESSING_FAILED');
    });

    it('should throw BadRequestException when handleWebhookEvent throws', async () => {
      const event = { type: 'checkout.session.completed' };
      mockStripeService.constructEvent.mockReturnValue(event);
      mockStripeService.handleWebhookEvent.mockRejectedValue(
        new Error('Processing error'),
      );

      await expect(
        controller.handleWebhook(signature, mockRequest),
      ).rejects.toThrow(BadRequestException);
      await expect(
        controller.handleWebhook(signature, mockRequest),
      ).rejects.toThrow('WEBHOOK_PROCESSING_FAILED');
    });
  });
});
