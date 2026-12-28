import {
  BadRequestException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import {
  ORDER_REPOSITORY,
  OrderRepository,
} from '../infrastructure/persistence/order.repository';
import {
  TRANSLATION_REPOSITORY,
  TranslationRepository,
} from '../../translations/infrastructure/persistence/translation.repository';
import { QueueService } from '../../queue/queue.service';
import {
  TRANSLATION_SCHEDULER_QUEUE,
  ZIP_GENERATION_QUEUE,
} from '../../queue/queue.constants';
import { OrderStatus } from '../domain/order-status.enum';
import { ActivityLogService } from '../../activity-log/activity-log.service';
import { ActivityType } from '../../activity-log/domain/activity-log';

const TARGET_LANGUAGE_CODE_REGEX = /^[a-z]{2,3}(?:_[A-Z0-9]{2,4})?$/;

@Injectable()
export class AdminOrdersService {
  private readonly logger = new Logger(AdminOrdersService.name);

  constructor(
    @Inject(ORDER_REPOSITORY)
    private readonly orderRepository: OrderRepository,
    @Inject(TRANSLATION_REPOSITORY)
    private readonly translationRepository: TranslationRepository,
    private readonly queueService: QueueService,
    private readonly activityLogService: ActivityLogService,
  ) {}

  async retryFailedOrder(
    orderUUID: string,
  ): Promise<{ success: boolean; message: string }> {
    const order = await this.orderRepository.findByUuid(orderUUID);
    if (!order) {
      throw new NotFoundException('ORDER_NOT_FOUND');
    }

    if (order.status !== OrderStatus.FAILED) {
      throw new BadRequestException('INVALID_ORDER_STATUS');
    }

    if (!order.paidAt) {
      throw new BadRequestException('NO_PAYMENT_RECORD');
    }

    await this.orderRepository.update(order.id, {
      status: OrderStatus.IN_PROCESS,
      errorMessage: null,
      isZipReady: false,
      completedAt: null,
    });

    await this.translationRepository.deleteOrderTranslationsByOrderUUID(
      orderUUID,
    );

    await this.queueService.removeJob(ZIP_GENERATION_QUEUE, `zip-${orderUUID}`);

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

    await this.activityLogService.log({
      userId: order.userId ?? null,
      action: ActivityType.ORDER_RETRIED,
      metadata: { orderUUID },
    });

    this.logger.log(`Order ${orderUUID} retried successfully`);

    return {
      success: true,
      message: `Order ${orderUUID} has been re-queued for processing`,
    };
  }

  async retryOrderLanguage(
    orderUUID: string,
    targetLanguage: string,
  ): Promise<{ success: boolean; message: string }> {
    const order = await this.orderRepository.findByUuid(orderUUID);
    if (!order) {
      throw new NotFoundException('ORDER_NOT_FOUND');
    }

    if (!order.paidAt) {
      throw new BadRequestException('NO_PAYMENT_RECORD');
    }

    const allowedStatuses = [
      OrderStatus.FAILED,
      OrderStatus.IN_PROCESS,
      OrderStatus.COMPLETED,
    ];
    if (!allowedStatuses.includes(order.status)) {
      throw new BadRequestException('INVALID_ORDER_STATUS');
    }

    const normalizedLanguage = targetLanguage.trim();
    if (!TARGET_LANGUAGE_CODE_REGEX.test(normalizedLanguage)) {
      throw new BadRequestException('INVALID_TARGET_LANGUAGE_FORMAT');
    }

    const orderTargetLanguages = order.targetLanguages || [];
    if (!orderTargetLanguages.includes(normalizedLanguage)) {
      throw new BadRequestException('INVALID_TARGET_LANGUAGE');
    }

    await this.orderRepository.update(order.id, {
      status: OrderStatus.IN_PROCESS,
      errorMessage: null,
      isZipReady: false,
      completedAt: null,
    });

    await this.translationRepository.deleteOrderTranslationsByOrderUUIDAndLanguage(
      orderUUID,
      normalizedLanguage,
    );

    await this.queueService.removeJob(ZIP_GENERATION_QUEUE, `zip-${orderUUID}`);

    // Pass retryEpoch so the scheduler generates fresh job IDs for each chunk,
    // bypassing BullMQ v5 deduplication which silently ignores queue.add() when
    // a job with the same ID still exists in Redis (completed, failed, or active).
    await this.queueService.addJob(
      TRANSLATION_SCHEDULER_QUEUE,
      {
        orderUUID,
        orderId: order.id,
        targetLanguages: [normalizedLanguage],
        retryEpoch: Date.now(),
      },
      {
        attempts: 5,
        backoff: {
          type: 'exponential',
          delay: 5000,
        },
        removeOnComplete: true,
      },
    );

    await this.activityLogService.log({
      userId: order.userId ?? null,
      action: ActivityType.ORDER_RETRIED,
      metadata: {
        orderUUID,
        targetLanguage: normalizedLanguage,
        scope: 'single-language',
      },
    });

    this.logger.log(
      `Order ${orderUUID} language retry queued for ${normalizedLanguage} (was ${order.status})`,
    );

    return {
      success: true,
      message: `Order ${orderUUID} language ${normalizedLanguage} has been re-queued for processing`,
    };
  }

  async reprocessOrder(
    orderUUID: string,
  ): Promise<{ success: boolean; message: string }> {
    const order = await this.orderRepository.findByUuid(orderUUID);
    if (!order) {
      throw new NotFoundException('ORDER_NOT_FOUND');
    }

    const allowedStatuses = [OrderStatus.FAILED, OrderStatus.COMPLETED];
    if (!allowedStatuses.includes(order.status)) {
      throw new BadRequestException('INVALID_ORDER_STATUS');
    }

    if (!order.paidAt) {
      throw new BadRequestException('NO_PAYMENT_RECORD');
    }

    await this.orderRepository.update(order.id, {
      status: OrderStatus.IN_PROCESS,
      errorMessage: null,
      isZipReady: false,
      completedAt: null,
    });

    await this.translationRepository.deleteOrderTranslationsByOrderUUID(
      orderUUID,
    );

    await this.queueService.removeJob(ZIP_GENERATION_QUEUE, `zip-${orderUUID}`);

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

    await this.activityLogService.log({
      userId: order.userId ?? null,
      action: ActivityType.ORDER_REPROCESSED,
      metadata: { orderUUID, previousStatus: order.status },
    });

    this.logger.log(
      `Order ${orderUUID} reprocessed successfully (was ${order.status})`,
    );

    return {
      success: true,
      message: `Order ${orderUUID} has been re-queued for processing`,
    };
  }

  async resetOrder(
    orderUUID: string,
  ): Promise<{ success: boolean; message: string }> {
    const order = await this.orderRepository.findByUuid(orderUUID);
    if (!order) {
      throw new NotFoundException('ORDER_NOT_FOUND');
    }

    if (!order.paidAt) {
      throw new BadRequestException('NO_PAYMENT_RECORD');
    }

    const previousStatus = order.status;

    await this.orderRepository.update(order.id, {
      status: OrderStatus.IN_PROCESS,
      errorMessage: null,
      isZipReady: false,
      completedAt: null,
    });

    await this.translationRepository.deleteOrderTranslationsByOrderUUID(
      orderUUID,
    );

    await this.queueService.removeJob(ZIP_GENERATION_QUEUE, `zip-${orderUUID}`);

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

    await this.activityLogService.log({
      userId: order.userId ?? null,
      action: ActivityType.ORDER_RESET,
      metadata: { orderUUID, previousStatus },
    });

    this.logger.log(
      `Order ${orderUUID} reset successfully (was ${previousStatus})`,
    );

    return {
      success: true,
      message: `Order ${orderUUID} has been reset and re-queued (was ${previousStatus})`,
    };
  }

  async cancelOrder(
    orderUUID: string,
  ): Promise<{ success: boolean; message: string }> {
    const order = await this.orderRepository.findByUuid(orderUUID);
    if (!order) {
      throw new NotFoundException('ORDER_NOT_FOUND');
    }

    const previousStatus = order.status;

    await this.orderRepository.update(order.id, {
      status: OrderStatus.CANCELED,
      canceledAt: new Date(),
      errorMessage: null,
      isZipReady: false,
    });

    await this.translationRepository.deleteOrderTranslationsByOrderUUID(
      orderUUID,
    );

    await this.queueService.removeJob(ZIP_GENERATION_QUEUE, `zip-${orderUUID}`);

    await this.activityLogService.log({
      userId: order.userId ?? null,
      action: ActivityType.ORDER_CANCELED,
      metadata: { orderUUID, previousStatus },
    });

    this.logger.log(
      `Order ${orderUUID} canceled successfully (was ${previousStatus})`,
    );

    return {
      success: true,
      message: `Order ${orderUUID} has been canceled (was ${previousStatus})`,
    };
  }
}
