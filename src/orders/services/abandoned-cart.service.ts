import { Injectable, Logger, Inject } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import {
  ORDER_REPOSITORY,
  OrderRepository,
} from '../infrastructure/persistence/order.repository';
import { MailService } from '../../mail/mail.service';

@Injectable()
export class AbandonedCartService {
  private readonly logger = new Logger(AbandonedCartService.name);
  private readonly REMINDER_DELAY_HOURS = 24;

  constructor(
    @Inject(ORDER_REPOSITORY)
    private readonly orderRepository: OrderRepository,
    private readonly mailService: MailService,
  ) {}

  @Cron(CronExpression.EVERY_HOUR)
  async checkAbandonedCarts(): Promise<void> {
    this.logger.log('Checking for abandoned carts...');

    const cutoffTime = new Date();
    cutoffTime.setHours(cutoffTime.getHours() - this.REMINDER_DELAY_HOURS);

    // Find orders that are CREATED, have email, created more than 24h ago, and no reminder sent
    const abandonedOrders =
      await this.orderRepository.findAbandonedOrders(cutoffTime);

    let processedCount = 0;
    for (const order of abandonedOrders) {
      // Skip orders without email
      if (!order.email) {
        continue;
      }

      try {
        await this.mailService.abandonedCartReminder({
          to: order.email,
          data: {
            orderUUID: order.uuid,
            languageCount: order.targetLanguages?.length || 51,
            totalPrice: order.totalPrice || '50.00',
          },
        });

        // Mark reminder as sent
        await this.orderRepository.update(order.id, {
          abandonedCartReminderSent: true,
        });

        processedCount++;
      } catch (error) {
        this.logger.error(
          `Failed to send reminder for order ${order.uuid}: ${(error as Error).message}`,
        );
      }
    }

    this.logger.log(
      `Processed ${processedCount} of ${abandonedOrders.length} abandoned carts`,
    );
  }
}
