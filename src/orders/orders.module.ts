import { Module, forwardRef } from '@nestjs/common';
import { RelationalOrderPersistenceModule } from './infrastructure/persistence/relational/relational-persistence.module';
import { OrdersController } from './orders.controller';
import { AdminOrdersController } from './admin-orders.controller';
import { OrdersService } from './services/orders.service';
import { AdminOrdersService } from './services/admin-orders.service';
import { PricingService } from './services/pricing.service';
import { NextjsPricingService } from './services/nextjs-pricing.service';
import { AbandonedCartService } from './services/abandoned-cart.service';
import { FormatDetectorService } from '../workers/services/format-detector.service';
import { FormatValidatorService } from '../workers/services/format-validator.service';
import { NestedJsonHandlerService } from '../workers/services/nested-json-handler.service';
import { IcuParserService } from '../workers/services/icu-parser.service';
import { NamespaceMergeService } from '../workers/services/namespace-merge.service';
import { OpenAIModule } from '../openai/openai.module';
import { MailModule } from '../mail/mail.module';
import { UsersModule } from '../users/users.module';
import { StripeModule } from '../stripe/stripe.module';
import { RelationalTranslationPersistenceModule } from '../translations/infrastructure/persistence/relational/relational-persistence.module';
import { ZipModule } from '../zip/zip.module';
import { ActivityLogModule } from '../activity-log/activity-log.module';
import { QueueModule } from '../queue/queue.module';

@Module({
  imports: [
    RelationalOrderPersistenceModule,
    RelationalTranslationPersistenceModule,
    OpenAIModule,
    MailModule,
    UsersModule,
    ZipModule,
    ActivityLogModule,
    QueueModule,
    forwardRef(() => StripeModule),
  ],
  controllers: [OrdersController, AdminOrdersController],
  providers: [
    OrdersService,
    AdminOrdersService,
    PricingService,
    NextjsPricingService,
    AbandonedCartService,
    FormatDetectorService,
    FormatValidatorService,
    NestedJsonHandlerService,
    IcuParserService,
    NamespaceMergeService,
  ],
  exports: [
    RelationalOrderPersistenceModule,
    OrdersService,
    AdminOrdersService,
    PricingService,
    NextjsPricingService,
    FormatDetectorService,
    FormatValidatorService,
    NestedJsonHandlerService,
    IcuParserService,
    NamespaceMergeService,
  ],
})
export class OrdersModule {}
