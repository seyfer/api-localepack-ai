import { Module } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { Queue } from 'bullmq';
import { AllConfigType } from '../config/config.type';
import {
  DEAD_LETTER_QUEUE,
  DEFAULT_QUEUE,
  FILE_PROCESSING_QUEUE,
  TRANSLATION_QUEUE,
  TRANSLATION_SCHEDULER_QUEUE,
  ZIP_GENERATION_QUEUE,
} from './queue.constants';
import { QueueService } from './queue.service';
import { buildQueueConnectionFromUrl } from './util/queue-connection.util';

const createQueueProvider = (
  token: string,
  getQueueName: (configService: ConfigService<AllConfigType>) => string,
) => ({
  provide: token,
  inject: [ConfigService],
  useFactory: (configService: ConfigService<AllConfigType>) => {
    const redisUrl = configService.getOrThrow('queue.redisUrl', {
      infer: true,
    });
    const prefix = configService.get('queue.prefix', { infer: true });
    const connection = buildQueueConnectionFromUrl(redisUrl);
    const queueName = getQueueName(configService);

    return new Queue(queueName, {
      connection,
      ...(prefix ? { prefix } : {}),
      defaultJobOptions: {
        removeOnComplete: { count: 10 },
        removeOnFail: { count: 20, age: 3600 },
      },
    });
  },
});

@Module({
  imports: [ConfigModule],
  providers: [
    createQueueProvider(DEFAULT_QUEUE, (configService) =>
      configService.getOrThrow('queue.defaultQueueName', { infer: true }),
    ),
    createQueueProvider(FILE_PROCESSING_QUEUE, () => FILE_PROCESSING_QUEUE),
    createQueueProvider(
      TRANSLATION_SCHEDULER_QUEUE,
      () => TRANSLATION_SCHEDULER_QUEUE,
    ),
    createQueueProvider(TRANSLATION_QUEUE, () => TRANSLATION_QUEUE),
    createQueueProvider(ZIP_GENERATION_QUEUE, () => ZIP_GENERATION_QUEUE),
    createQueueProvider(DEAD_LETTER_QUEUE, () => DEAD_LETTER_QUEUE),
    QueueService,
  ],
  exports: [
    DEFAULT_QUEUE,
    FILE_PROCESSING_QUEUE,
    TRANSLATION_SCHEDULER_QUEUE,
    TRANSLATION_QUEUE,
    ZIP_GENERATION_QUEUE,
    DEAD_LETTER_QUEUE,
    QueueService,
  ],
})
export class QueueModule {}
