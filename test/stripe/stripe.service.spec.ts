import { beforeEach, describe, it, expect, vi } from 'vitest';
import { Test, TestingModule } from '@nestjs/testing';
import { ConfigService } from '@nestjs/config';
import { BadRequestException } from '@nestjs/common';
import { StripeService } from '../../src/stripe/stripe.service';
import { UsersService } from '../../src/users/users.service';
import { OrdersService } from '../../src/orders/services/orders.service';
import { QueueService } from '../../src/queue/queue.service';
import { MailService } from '../../src/mail/mail.service';
import { ActivityLogService } from '../../src/activity-log/activity-log.service';
import { TRANSLATION_SCHEDULER_QUEUE } from '../../src/queue/queue.constants';
import { ActivityType } from '../../src/activity-log/domain/activity-log';
import { OrderStatus } from '../../src/orders/domain/order-status.enum';

const mockStripe = {
  checkout: {
    sessions: {
      create: vi.fn(),
      retrieve: vi.fn(),
      list: vi.fn(),
    },
  },
  webhooks: {
    constructEvent: vi.fn(),
  },
  refunds: {
    create: vi.fn(),
  },
};

describe('StripeService', () => {
  let service: StripeService;
  let mockConfigService: { get: ReturnType<typeof vi.fn> };
  let mockUsersService: {
    createOrFindByEmail: ReturnType<typeof vi.fn>;
    findByStripeCustomerId: ReturnType<typeof vi.fn>;
  };
  let mockOrdersService: {
    findByUuid: ReturnType<typeof vi.fn>;
    updateOrderPayment: ReturnType<typeof vi.fn>;
    updateOrderStatus: ReturnType<typeof vi.fn>;
    findByStripePaymentIntentId: ReturnType<typeof vi.fn>;
  };
  let mockQueueService: { addJob: ReturnType<typeof vi.fn> };
  let mockMailService: {
    orderPaymentConfirmation: ReturnType<typeof vi.fn>;
    orderRefundConfirmation: ReturnType<typeof vi.fn>;
  };
  let mockActivityLogService: { log: ReturnType<typeof vi.fn> };

  beforeEach(async () => {
    vi.clearAllMocks();

    mockConfigService = {
      get: vi.fn((key: string) => {
        const config: Record<string, string> = {
          'stripe.secretKey': 'sk_test_xxx',
          'stripe.webhookSecret': 'whsec_xxx',
          'app.frontendDomain': 'https://test.localepack.app',
          'app.name': 'LocalePack',
        };
        return config[key];
      }),
    };
    mockUsersService = {
      createOrFindByEmail: vi.fn(),
      findByStripeCustomerId: vi.fn(),
    };
    mockOrdersService = {
      findByUuid: vi.fn(),
      updateOrderPayment: vi.fn().mockResolvedValue(undefined),
      updateOrderStatus: vi.fn().mockResolvedValue(undefined),
      findByStripePaymentIntentId: vi.fn(),
    };
    mockQueueService = { addJob: vi.fn().mockResolvedValue(undefined) };
    mockMailService = {
      orderPaymentConfirmation: vi.fn().mockResolvedValue(undefined),
      orderRefundConfirmation: vi.fn().mockResolvedValue(undefined),
    };
    mockActivityLogService = { log: vi.fn().mockResolvedValue({ id: 1 }) };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        StripeService,
        { provide: ConfigService, useValue: mockConfigService },
        { provide: UsersService, useValue: mockUsersService },
        { provide: OrdersService, useValue: mockOrdersService },
        { provide: QueueService, useValue: mockQueueService },
        { provide: MailService, useValue: mockMailService },
        { provide: ActivityLogService, useValue: mockActivityLogService },
      ],
    })
      .overrideProvider(OrdersService)
      .useValue(mockOrdersService)
      .compile();

    module.useLogger(false);
    service = module.get<StripeService>(StripeService);
    (service as any).stripe = mockStripe;
  });

  describe('should be defined', () => {
    it('should be defined', () => {
      expect(service).toBeDefined();
    });
  });

  describe('createCheckoutSession', () => {
    it('should create Stripe checkout session with correct params', async () => {
      mockStripe.checkout.sessions.create.mockResolvedValue({
        id: 'cs_test_123',
        url: 'https://checkout.stripe.com/pay/cs_test_123',
      });

      await service.createCheckoutSession({
        orderUUID: 'ord-1',
        email: 'u@test.com',
        amount: 29.99,
        description: 'Translation order',
      });

      expect(mockStripe.checkout.sessions.create).toHaveBeenCalledWith({
        mode: 'payment',
        automatic_tax: { enabled: true },
        payment_method_types: ['card'],
        customer_email: 'u@test.com',
        line_items: [
          {
            price_data: {
              currency: 'usd',
              product_data: {
                name: 'Chrome Extension Translation',
                description: 'Translation order',
              },
              unit_amount: 2999,
            },
            quantity: 1,
          },
        ],
        success_url:
          'https://test.localepack.app/checkout/ord-1/success?session_id={CHECKOUT_SESSION_ID}',
        cancel_url: 'https://test.localepack.app/checkout/ord-1',
        metadata: { orderUUID: 'ord-1' },
      });
    });

    it('should convert dollar amount to cents', async () => {
      mockStripe.checkout.sessions.create.mockResolvedValue({
        id: 'cs_1',
        url: 'https://checkout.stripe.com/1',
      });

      await service.createCheckoutSession({
        orderUUID: 'ord-1',
        email: 'u@test.com',
        amount: 19.99,
        description: 'Order',
      });

      const call = mockStripe.checkout.sessions.create.mock.calls[0][0];
      expect(call.line_items[0].price_data.unit_amount).toBe(1999);
    });

    it('should use default URLs when none provided', async () => {
      mockStripe.checkout.sessions.create.mockResolvedValue({
        id: 'cs_1',
        url: 'https://checkout.stripe.com/1',
      });

      await service.createCheckoutSession({
        orderUUID: 'ord-uuid',
        email: 'u@test.com',
        amount: 10,
        description: 'Order',
      });

      const call = mockStripe.checkout.sessions.create.mock.calls[0][0];
      expect(call.success_url).toContain('checkout/ord-uuid/success');
      expect(call.cancel_url).toContain('checkout/ord-uuid');
    });

    it('should include orderUUID in session metadata', async () => {
      mockStripe.checkout.sessions.create.mockResolvedValue({
        id: 'cs_1',
        url: 'https://checkout.stripe.com/1',
      });

      await service.createCheckoutSession({
        orderUUID: 'my-order-uuid',
        email: 'u@test.com',
        amount: 5,
        description: 'Order',
        metadata: { custom: 'value' },
      });

      const call = mockStripe.checkout.sessions.create.mock.calls[0][0];
      expect(call.metadata).toMatchObject({
        orderUUID: 'my-order-uuid',
        custom: 'value',
      });
    });
  });

  describe('handleWebhookEvent', () => {
    it('should handle checkout.session.completed event', async () => {
      const session = {
        id: 'cs_1',
        payment_intent: 'pi_1',
        amount_total: 2999,
        metadata: { orderUUID: 'ord-1' },
      };
      mockOrdersService.findByUuid.mockResolvedValue({
        id: 1,
        uuid: 'ord-1',
        email: 'u@test.com',
        userId: null,
      });

      await service.handleWebhookEvent({
        type: 'checkout.session.completed',
        data: { object: session },
      } as any);

      expect(mockOrdersService.updateOrderPayment).toHaveBeenCalledWith(1, {
        status: expect.any(String),
        stripeSessionId: 'cs_1',
        stripePaymentIntentId: 'pi_1',
        paidAt: expect.any(Date),
      });
    });

    it('should log and skip unhandled event types', async () => {
      await service.handleWebhookEvent({
        type: 'payment_intent.succeeded',
        data: { object: {} },
      } as any);

      expect(mockOrdersService.findByUuid).not.toHaveBeenCalled();
    });

    it('should skip checkout without orderUUID in metadata', async () => {
      await service.handleWebhookEvent({
        type: 'checkout.session.completed',
        data: { object: { id: 'cs_1', metadata: {} } },
      } as any);

      expect(mockOrdersService.findByUuid).not.toHaveBeenCalled();
    });
  });

  describe('handleOrderPaymentCompleted', () => {
    const session = {
      id: 'cs_1',
      payment_intent: 'pi_1',
      amount_total: 2999,
      metadata: { orderUUID: 'ord-1' },
    };

    it('should update order status to IN_PROCESS with payment details', async () => {
      mockOrdersService.findByUuid.mockResolvedValue({
        id: 10,
        uuid: 'ord-1',
        email: 'u@test.com',
        userId: null,
      });

      await service.handleOrderPaymentCompleted(session as any, 'ord-1');

      expect(mockOrdersService.updateOrderPayment).toHaveBeenCalledWith(10, {
        status: OrderStatus.IN_PROCESS,
        stripeSessionId: 'cs_1',
        stripePaymentIntentId: 'pi_1',
        paidAt: expect.any(Date),
      });
    });

    it('should log PAYMENT_COMPLETED activity', async () => {
      mockOrdersService.findByUuid.mockResolvedValue({
        id: 1,
        uuid: 'ord-1',
        email: 'u@test.com',
        userId: 42,
      });

      await service.handleOrderPaymentCompleted(session as any, 'ord-1');

      expect(mockActivityLogService.log).toHaveBeenCalledWith({
        userId: 42,
        action: ActivityType.PAYMENT_COMPLETED,
        metadata: expect.objectContaining({
          orderUUID: 'ord-1',
          stripeSessionId: 'cs_1',
          stripePaymentIntentId: 'pi_1',
        }),
      });
    });

    it('should send confirmation email when order has email', async () => {
      mockOrdersService.findByUuid.mockResolvedValue({
        id: 1,
        uuid: 'ord-1',
        email: 'user@test.com',
        userId: null,
      });

      await service.handleOrderPaymentCompleted(session as any, 'ord-1');

      expect(mockMailService.orderPaymentConfirmation).toHaveBeenCalledWith({
        to: 'user@test.com',
        data: expect.objectContaining({
          orderUUID: 'ord-1',
          amount: '29.99',
        }),
      });
    });

    it('should NOT fail when confirmation email throws', async () => {
      mockOrdersService.findByUuid.mockResolvedValue({
        id: 1,
        uuid: 'ord-1',
        email: 'u@test.com',
        userId: null,
      });
      mockMailService.orderPaymentConfirmation.mockRejectedValue(
        new Error('SMTP error'),
      );

      await expect(
        service.handleOrderPaymentCompleted(session as any, 'ord-1'),
      ).resolves.not.toThrow();
    });

    it('should add translation scheduler job to queue', async () => {
      mockOrdersService.findByUuid.mockResolvedValue({
        id: 5,
        uuid: 'ord-1',
        email: null,
        userId: null,
      });

      await service.handleOrderPaymentCompleted(session as any, 'ord-1');

      expect(mockQueueService.addJob).toHaveBeenCalledWith(
        TRANSLATION_SCHEDULER_QUEUE,
        { orderUUID: 'ord-1', orderId: 5 },
        expect.objectContaining({
          attempts: 5,
          backoff: { type: 'exponential', delay: 5000 },
        }),
      );
    });

    it('should NOT fail when queue job addition throws', async () => {
      mockOrdersService.findByUuid.mockResolvedValue({
        id: 1,
        uuid: 'ord-1',
        email: null,
        userId: null,
      });
      mockQueueService.addJob.mockRejectedValue(new Error('Redis error'));

      await expect(
        service.handleOrderPaymentCompleted(session as any, 'ord-1'),
      ).resolves.not.toThrow();
    });

    it('should return early when order not found', async () => {
      mockOrdersService.findByUuid.mockResolvedValue(null);

      await service.handleOrderPaymentCompleted(session as any, 'ord-1');

      expect(mockOrdersService.updateOrderPayment).not.toHaveBeenCalled();
      expect(mockQueueService.addJob).not.toHaveBeenCalled();
    });

    it('should skip email when order has no email', async () => {
      mockOrdersService.findByUuid.mockResolvedValue({
        id: 1,
        uuid: 'ord-1',
        email: null,
        userId: null,
      });

      await service.handleOrderPaymentCompleted(session as any, 'ord-1');

      expect(mockMailService.orderPaymentConfirmation).not.toHaveBeenCalled();
    });
  });

  describe('adminConfirmPayment', () => {
    it('should find Stripe session and trigger payment flow', async () => {
      mockOrdersService.findByUuid.mockResolvedValue({
        id: 1,
        uuid: 'ord-1',
        email: 'u@test.com',
        userId: null,
        paidAt: null,
      });
      mockStripe.checkout.sessions.list.mockResolvedValue({
        data: [
          {
            id: 'cs_1',
            payment_intent: 'pi_1',
            payment_status: 'paid',
            amount_total: 1999,
            metadata: { orderUUID: 'ord-1' },
          },
        ],
      });

      const result = await service.adminConfirmPayment('ord-1');

      expect(result.success).toBe(true);
      expect(mockOrdersService.updateOrderPayment).toHaveBeenCalled();
    });

    it('should throw BadRequestException when order not found', async () => {
      mockOrdersService.findByUuid.mockResolvedValue(null);

      await expect(service.adminConfirmPayment('ord-1')).rejects.toThrow(
        BadRequestException,
      );
      await expect(service.adminConfirmPayment('ord-1')).rejects.toThrow(
        'ORDER_NOT_FOUND',
      );
    });

    it('should throw BadRequestException when order already paid', async () => {
      mockOrdersService.findByUuid.mockResolvedValue({
        id: 1,
        uuid: 'ord-1',
        paidAt: new Date(),
      });

      await expect(service.adminConfirmPayment('ord-1')).rejects.toThrow(
        BadRequestException,
      );
      await expect(service.adminConfirmPayment('ord-1')).rejects.toThrow(
        'ORDER_ALREADY_PAID',
      );
    });

    it('should throw BadRequestException when no paid session found', async () => {
      mockOrdersService.findByUuid.mockResolvedValue({
        id: 1,
        uuid: 'ord-1',
        paidAt: null,
      });
      mockStripe.checkout.sessions.list.mockResolvedValue({ data: [] });

      await expect(service.adminConfirmPayment('ord-1')).rejects.toThrow(
        BadRequestException,
      );
      await expect(service.adminConfirmPayment('ord-1')).rejects.toThrow(
        'STRIPE_SESSION_NOT_FOUND',
      );
    });
  });

  describe('adminRefundOrder', () => {
    it('should issue refund and update order status', async () => {
      mockOrdersService.findByUuid.mockResolvedValue({
        id: 1,
        uuid: 'ord-1',
        email: 'u@test.com',
        userId: 42,
        status: 'IN_PROCESS',
        stripePaymentIntentId: 'pi_1',
        paidAt: new Date(),
      });
      mockStripe.refunds.create.mockResolvedValue({
        id: 're_1',
        amount: 2999,
      });

      const result = await service.adminRefundOrder(
        'ord-1',
        'Customer request',
      );

      expect(result.success).toBe(true);
      expect(mockStripe.refunds.create).toHaveBeenCalledWith({
        payment_intent: 'pi_1',
      });
      expect(mockOrdersService.updateOrderStatus).toHaveBeenCalledWith(
        1,
        OrderStatus.REFUNDED,
      );
      expect(mockActivityLogService.log).toHaveBeenCalledWith({
        userId: 42,
        action: ActivityType.REFUND_ISSUED,
        metadata: expect.objectContaining({
          orderUUID: 'ord-1',
          refundId: 're_1',
          reason: 'Customer request',
          source: 'admin',
        }),
      });
      expect(mockMailService.orderRefundConfirmation).toHaveBeenCalledWith({
        to: 'u@test.com',
        data: { orderUUID: 'ord-1', amount: '29.99' },
      });
    });

    it('should throw when order not found', async () => {
      mockOrdersService.findByUuid.mockResolvedValue(null);

      await expect(service.adminRefundOrder('ord-x')).rejects.toThrow(
        BadRequestException,
      );
      await expect(service.adminRefundOrder('ord-x')).rejects.toThrow(
        'ORDER_NOT_FOUND',
      );
    });

    it('should throw when order already refunded', async () => {
      mockOrdersService.findByUuid.mockResolvedValue({
        id: 1,
        uuid: 'ord-1',
        status: 'REFUNDED',
        stripePaymentIntentId: 'pi_1',
        paidAt: new Date(),
      });

      await expect(service.adminRefundOrder('ord-1')).rejects.toThrow(
        BadRequestException,
      );
      await expect(service.adminRefundOrder('ord-1')).rejects.toThrow(
        'ORDER_ALREADY_REFUNDED',
      );
    });

    it('should throw when order has no payment intent', async () => {
      mockOrdersService.findByUuid.mockResolvedValue({
        id: 1,
        uuid: 'ord-1',
        status: 'COMPLETED',
        stripePaymentIntentId: null,
        paidAt: null,
      });

      await expect(service.adminRefundOrder('ord-1')).rejects.toThrow(
        BadRequestException,
      );
      await expect(service.adminRefundOrder('ord-1')).rejects.toThrow(
        'NO_PAYMENT_RECORD',
      );
    });

    it('should not fail when refund email throws', async () => {
      mockOrdersService.findByUuid.mockResolvedValue({
        id: 1,
        uuid: 'ord-1',
        email: 'u@test.com',
        userId: null,
        status: 'IN_PROCESS',
        stripePaymentIntentId: 'pi_1',
        paidAt: new Date(),
      });
      mockStripe.refunds.create.mockResolvedValue({
        id: 're_1',
        amount: 1000,
      });
      mockMailService.orderRefundConfirmation.mockRejectedValue(
        new Error('SMTP error'),
      );

      await expect(service.adminRefundOrder('ord-1')).resolves.not.toThrow();
      expect(mockOrdersService.updateOrderStatus).toHaveBeenCalled();
    });
  });

  describe('handleWebhookEvent — charge.refunded', () => {
    it('should update order status when charge is refunded', async () => {
      mockOrdersService.findByStripePaymentIntentId.mockResolvedValue({
        id: 1,
        uuid: 'ord-1',
        email: 'u@test.com',
        userId: null,
        status: 'IN_PROCESS',
      });

      await service.handleWebhookEvent({
        type: 'charge.refunded',
        data: {
          object: {
            id: 'ch_1',
            payment_intent: 'pi_1',
            amount_refunded: 2999,
          },
        },
      } as any);

      expect(
        mockOrdersService.findByStripePaymentIntentId,
      ).toHaveBeenCalledWith('pi_1');
      expect(mockOrdersService.updateOrderStatus).toHaveBeenCalledWith(
        1,
        OrderStatus.REFUNDED,
      );
      expect(mockActivityLogService.log).toHaveBeenCalledWith({
        userId: null,
        action: ActivityType.REFUND_ISSUED,
        metadata: expect.objectContaining({
          orderUUID: 'ord-1',
          chargeId: 'ch_1',
          source: 'stripe_dashboard',
        }),
      });
    });

    it('should skip when no order found for payment intent', async () => {
      mockOrdersService.findByStripePaymentIntentId.mockResolvedValue(null);

      await service.handleWebhookEvent({
        type: 'charge.refunded',
        data: {
          object: {
            id: 'ch_1',
            payment_intent: 'pi_unknown',
            amount_refunded: 1000,
          },
        },
      } as any);

      expect(mockOrdersService.updateOrderStatus).not.toHaveBeenCalled();
    });

    it('should be idempotent when order already refunded', async () => {
      mockOrdersService.findByStripePaymentIntentId.mockResolvedValue({
        id: 1,
        uuid: 'ord-1',
        email: 'u@test.com',
        userId: null,
        status: 'REFUNDED',
      });

      await service.handleWebhookEvent({
        type: 'charge.refunded',
        data: {
          object: {
            id: 'ch_1',
            payment_intent: 'pi_1',
            amount_refunded: 2999,
          },
        },
      } as any);

      expect(mockOrdersService.updateOrderStatus).not.toHaveBeenCalled();
    });

    it('should skip when charge has no payment_intent', async () => {
      await service.handleWebhookEvent({
        type: 'charge.refunded',
        data: {
          object: {
            id: 'ch_1',
            payment_intent: null,
            amount_refunded: 1000,
          },
        },
      } as any);

      expect(
        mockOrdersService.findByStripePaymentIntentId,
      ).not.toHaveBeenCalled();
    });
  });

  describe('handleWebhookEvent — payment_intent.payment_failed', () => {
    it('should log warning and not update any order', async () => {
      await service.handleWebhookEvent({
        type: 'payment_intent.payment_failed',
        data: {
          object: {
            id: 'pi_fail',
            last_payment_error: { message: 'Card declined' },
          },
        },
      } as any);

      expect(mockOrdersService.updateOrderPayment).not.toHaveBeenCalled();
      expect(mockOrdersService.updateOrderStatus).not.toHaveBeenCalled();
    });
  });
});
