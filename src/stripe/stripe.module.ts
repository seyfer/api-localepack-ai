import { Module, forwardRef } from '@nestjs/common';
import { StripeController } from './stripe.controller';
import { StripeService } from './stripe.service';
import { UsersModule } from '../users/users.module';
import { OrdersModule } from '../orders/orders.module';
import { QueueModule } from '../queue/queue.module';
import { MailModule } from '../mail/mail.module';
import { ActivityLogModule } from '../activity-log/activity-log.module';

/**
 * StripeModule for LocalePack.
 * Focused on one-time payments for translation orders.
 */
@Module({
  imports: [
    UsersModule,
    forwardRef(() => OrdersModule),
    QueueModule,
    MailModule,
    ActivityLogModule,
  ],
  controllers: [StripeController],
  providers: [StripeService],
  exports: [StripeService],
})
export class StripeModule {}
