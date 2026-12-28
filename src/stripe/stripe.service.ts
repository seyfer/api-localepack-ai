import {
  Injectable,
  Logger,
  Inject,
  forwardRef,
  BadRequestException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import Stripe from 'stripe';
import { UsersService } from '../users/users.service';
import { AllConfigType } from '../config/config.type';
import { OrdersService } from '../orders/services/orders.service';
import { QueueService } from '../queue/queue.service';
import { MailService } from '../mail/mail.service';
import { OrderStatus } from '../orders/domain/order-status.enum';
import { TRANSLATION_SCHEDULER_QUEUE } from '../queue/queue.constants';
import { ActivityLogService } from '../activity-log/activity-log.service';
import { ActivityType } from '../activity-log/domain/activity-log';

export interface CreateCheckoutSessionParams {
  orderUUID: string;
  email: string;
  amount: number; // in dollars
  description: string;
  successUrl?: string;
  cancelUrl?: string;
  metadata?: Record<string, string>;
}

export interface CheckoutSessionResult {
  sessionId: string;
  checkoutUrl: string;
}

/**
 * StripeService for LocalePack.
 * Focused on one-time payments for translation orders.
 * Subscription handling is disabled for now.
 */
@Injectable()
export class StripeService {
  private readonly logger = new Logger(StripeService.name);
  private readonly stripe: Stripe;
  private readonly webhookSecret: string;
  private readonly frontendDomain: string;

  constructor(
    private readonly configService: ConfigService<AllConfigType>,
    private readonly usersService: UsersService,
    @Inject(forwardRef(() => OrdersService))
    private readonly ordersService: OrdersService,
    private readonly queueService: QueueService,
    private readonly mailService: MailService,
    private readonly activityLogService: ActivityLogService,
  ) {
    const secretKey = this.configService.get('stripe.secretKey', {
      infer: true,
    });
    this.webhookSecret =
      this.configService.get('stripe.webhookSecret', { infer: true }) || '';
    this.frontendDomain =
      this.configService.get('app.frontendDomain', { infer: true }) ||
      'http://localhost:3000';

    if (secretKey) {
      this.stripe = new Stripe(secretKey, {
        apiVersion: '2025-02-24.acacia',
      });
    }
  }

  /**
   * Create Stripe Checkout Session for one-time payment
   */
  async createCheckoutSession(
    params: CreateCheckoutSessionParams,
  ): Promise<CheckoutSessionResult> {
    const {
      orderUUID,
      email,
      amount,
      description,
      successUrl,
      cancelUrl,
      metadata,
    } = params;

    // Build URLs with order UUID for tracking
    const defaultSuccessUrl = `${this.frontendDomain}/checkout/${orderUUID}/success?session_id={CHECKOUT_SESSION_ID}`;
    const defaultCancelUrl = `${this.frontendDomain}/checkout/${orderUUID}`;

    const session = await this.stripe.checkout.sessions.create({
      mode: 'payment',
      automatic_tax: { enabled: true },
      payment_method_types: ['card'],
      customer_email: email,
      line_items: [
        {
          price_data: {
            currency: 'usd',
            product_data: {
              name: 'Chrome Extension Translation',
              description: description,
            },
            unit_amount: Math.round(amount * 100), // Convert to cents
          },
          quantity: 1,
        },
      ],
      success_url: successUrl || defaultSuccessUrl,
      cancel_url: cancelUrl || defaultCancelUrl,
      metadata: {
        orderUUID,
        ...metadata,
      },
    });

    this.logger.log(
      `Created checkout session ${session.id} for order ${orderUUID}`,
    );

    return {
      sessionId: session.id,
      checkoutUrl: session.url!,
    };
  }

  /**
   * Retrieve a checkout session by ID
   */
  async getCheckoutSession(
    sessionId: string,
  ): Promise<Stripe.Checkout.Session> {
    return this.stripe.checkout.sessions.retrieve(sessionId);
  }

  constructEvent(payload: Buffer, signature: string): Stripe.Event {
    return this.stripe.webhooks.constructEvent(
      payload,
      signature,
      this.webhookSecret,
    );
  }

  async handleWebhookEvent(event: Stripe.Event): Promise<void> {
    this.logger.log(`Processing webhook event: ${event.type}`);

    switch (event.type) {
      // TODO: Re-enable subscription handling when needed
      // case 'customer.subscription.created':
      // case 'customer.subscription.updated':
      //   await this.handleSubscriptionUpdate(
      //     event.data.object as Stripe.Subscription,
      //   );
      //   break;
      // case 'customer.subscription.deleted':
      //   await this.handleSubscriptionDeleted(
      //     event.data.object as Stripe.Subscription,
      //   );
      //   break;
      case 'checkout.session.completed':
        await this.handleCheckoutCompleted(
          event.data.object as Stripe.Checkout.Session,
        );
        break;
      case 'charge.refunded':
        await this.handleChargeRefunded(event.data.object as Stripe.Charge);
        break;
      case 'payment_intent.payment_failed': {
        const failedIntent = event.data.object as Stripe.PaymentIntent;
        this.logger.warn(
          `Payment failed for PaymentIntent ${failedIntent.id}: ${failedIntent.last_payment_error?.message}`,
        );
        break;
      }
      default:
        this.logger.log(`Unhandled event type: ${event.type}`);
    }
  }

  private async handleCheckoutCompleted(
    session: Stripe.Checkout.Session,
  ): Promise<void> {
    // Check if this is a one-time payment for an order (has orderUUID in metadata)
    const orderUUID = session.metadata?.orderUUID;

    if (orderUUID) {
      // Handle one-time payment for order
      await this.handleOrderPaymentCompleted(session, orderUUID);
      return;
    }

    // TODO: Re-enable subscription checkout handling when needed
    // await this.handleSubscriptionCheckoutCompleted(session);
    this.logger.log('Checkout completed without orderUUID - skipping');
  }

  /**
   * Handle one-time payment completion for translation orders
   */
  async handleOrderPaymentCompleted(
    session: Stripe.Checkout.Session,
    orderUUID: string,
  ): Promise<void> {
    this.logger.log(`Processing order payment for: ${orderUUID}`);

    // Find the order
    const order = await this.ordersService.findByUuid(orderUUID);
    if (!order) {
      this.logger.warn(`Order not found for UUID: ${orderUUID}`);
      return;
    }

    // Update order with payment info
    await this.ordersService.updateOrderPayment(order.id, {
      status: OrderStatus.IN_PROCESS,
      stripeSessionId: session.id,
      stripePaymentIntentId: session.payment_intent as string,
      paidAt: new Date(),
    });

    this.logger.log(`Order ${orderUUID} marked as paid, status: IN_PROCESS`);

    await this.activityLogService.log({
      userId: order.userId ?? null,
      action: ActivityType.PAYMENT_COMPLETED,
      metadata: {
        orderUUID,
        stripeSessionId: session.id,
        stripePaymentIntentId: session.payment_intent as string,
        amount: session.amount_total
          ? (session.amount_total / 100).toFixed(2)
          : '0.00',
      },
    });

    // Send confirmation email
    if (order.email) {
      try {
        await this.mailService.orderPaymentConfirmation({
          to: order.email,
          data: {
            orderUUID,
            amount: session.amount_total
              ? (session.amount_total / 100).toFixed(2)
              : '0.00',
          },
        });
        this.logger.log(`Confirmation email sent to ${order.email}`);
      } catch (error) {
        this.logger.error(
          `Failed to send confirmation email: ${(error as Error).message}`,
        );
        // Don't throw - payment was successful, email failure shouldn't break the flow
      }
    }

    // Add job to translation queue
    try {
      await this.queueService.addJob(
        TRANSLATION_SCHEDULER_QUEUE,
        {
          orderUUID,
          orderId: order.id,
        },
        {
          attempts: 5,
          backoff: {
            type: 'exponential',
            delay: 5000,
          },
        },
      );
      this.logger.log(`Added translation job for order ${orderUUID}`);
    } catch (error) {
      this.logger.error(
        `Failed to queue translation job: ${(error as Error).message}`,
      );
      // Log but don't throw - we can manually process later
    }
  }

  /**
   * Admin: confirm payment for an order by looking up its Stripe checkout session.
   * Use when the checkout.session.completed webhook was missed.
   */
  async adminConfirmPayment(
    orderUUID: string,
  ): Promise<{ success: boolean; message: string }> {
    const order = await this.ordersService.findByUuid(orderUUID);
    if (!order) {
      throw new BadRequestException('ORDER_NOT_FOUND');
    }

    if (order.paidAt) {
      throw new BadRequestException('ORDER_ALREADY_PAID');
    }

    // Search Stripe for checkout sessions with this orderUUID in metadata
    const sessions = await this.stripe.checkout.sessions.list({
      limit: 10,
    });

    const session = sessions.data.find(
      (s) => s.metadata?.orderUUID === orderUUID && s.payment_status === 'paid',
    );

    if (!session) {
      throw new BadRequestException('STRIPE_SESSION_NOT_FOUND');
    }

    this.logger.log(
      `Admin confirming payment for order ${orderUUID}, session ${session.id}`,
    );

    await this.handleOrderPaymentCompleted(session, orderUUID);

    return {
      success: true,
      message: `Payment confirmed and processing started for order ${orderUUID}`,
    };
  }

  // TODO: Re-enable subscription handling when needed
  // private async handleSubscriptionUpdate(subscription: Stripe.Subscription): Promise<void> { ... }
  // private async handleSubscriptionDeleted(subscription: Stripe.Subscription): Promise<void> { ... }
  // private async handleSubscriptionCheckoutCompleted(session: Stripe.Checkout.Session): Promise<void> { ... }

  /**
   * Admin: issue a full refund for a paid order
   */
  async adminRefundOrder(
    orderUUID: string,
    reason?: string,
  ): Promise<{ success: boolean; message: string }> {
    const order = await this.ordersService.findByUuid(orderUUID);
    if (!order) {
      throw new BadRequestException('ORDER_NOT_FOUND');
    }

    if (order.status === OrderStatus.REFUNDED) {
      throw new BadRequestException('ORDER_ALREADY_REFUNDED');
    }

    if (!order.stripePaymentIntentId || !order.paidAt) {
      throw new BadRequestException('NO_PAYMENT_RECORD');
    }

    const refund = await this.stripe.refunds.create({
      payment_intent: order.stripePaymentIntentId,
    });

    await this.ordersService.updateOrderStatus(order.id, OrderStatus.REFUNDED);

    await this.activityLogService.log({
      userId: order.userId ?? null,
      action: ActivityType.REFUND_ISSUED,
      metadata: {
        orderUUID,
        refundId: refund.id,
        reason: reason || null,
        amount: refund.amount ? (refund.amount / 100).toFixed(2) : '0.00',
        source: 'admin',
      },
    });

    // Send refund confirmation email
    if (order.email) {
      try {
        await this.mailService.orderRefundConfirmation({
          to: order.email,
          data: {
            orderUUID,
            amount: refund.amount ? (refund.amount / 100).toFixed(2) : '0.00',
          },
        });
      } catch (error) {
        this.logger.error(
          `Failed to send refund confirmation email: ${(error as Error).message}`,
        );
      }
    }

    this.logger.log(`Refund ${refund.id} issued for order ${orderUUID}`);

    return {
      success: true,
      message: `Refund issued for order ${orderUUID} (refund ID: ${refund.id})`,
    };
  }

  /**
   * Handle charge.refunded webhook — covers refunds initiated from Stripe Dashboard
   */
  private async handleChargeRefunded(charge: Stripe.Charge): Promise<void> {
    const paymentIntentId =
      typeof charge.payment_intent === 'string'
        ? charge.payment_intent
        : charge.payment_intent?.id;

    if (!paymentIntentId) {
      this.logger.warn(
        'charge.refunded event has no payment_intent — skipping',
      );
      return;
    }

    const order =
      await this.ordersService.findByStripePaymentIntentId(paymentIntentId);

    if (!order) {
      this.logger.log(
        `No order found for PaymentIntent ${paymentIntentId} — skipping charge.refunded`,
      );
      return;
    }

    if (order.status === OrderStatus.REFUNDED) {
      this.logger.log(`Order ${order.uuid} already REFUNDED — idempotent skip`);
      return;
    }

    await this.ordersService.updateOrderStatus(order.id, OrderStatus.REFUNDED);

    await this.activityLogService.log({
      userId: order.userId ?? null,
      action: ActivityType.REFUND_ISSUED,
      metadata: {
        orderUUID: order.uuid,
        chargeId: charge.id,
        source: 'stripe_dashboard',
      },
    });

    // Send refund confirmation email
    if (order.email) {
      try {
        await this.mailService.orderRefundConfirmation({
          to: order.email,
          data: {
            orderUUID: order.uuid,
            amount: charge.amount_refunded
              ? (charge.amount_refunded / 100).toFixed(2)
              : '0.00',
          },
        });
      } catch (error) {
        this.logger.error(
          `Failed to send refund confirmation email: ${(error as Error).message}`,
        );
      }
    }

    this.logger.log(
      `Order ${order.uuid} marked as REFUNDED via charge.refunded webhook`,
    );
  }
}
