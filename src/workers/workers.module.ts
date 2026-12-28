import { Logger, Module, OnModuleInit } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { TypeOrmModule } from '@nestjs/typeorm';
import { BullModule } from '@nestjs/bullmq';
import { DataSource, DataSourceOptions } from 'typeorm';

import databaseConfig from '../database/config/database.config';
import appConfig from '../config/app.config';
import resendConfig from '../resend/config/resend.config';
import queueConfig from '../queue/config/queue.config';
import openaiConfig from '../openai/config/openai.config';
import fileConfig from '../config/file.config';

import { TypeOrmConfigService } from '../database/typeorm-config.service';
import { buildQueueConnectionFromUrl } from '../queue/util/queue-connection.util';
import {
  DEAD_LETTER_QUEUE,
  FILE_PROCESSING_QUEUE,
  TRANSLATION_QUEUE,
  TRANSLATION_SCHEDULER_QUEUE,
  ZIP_GENERATION_QUEUE,
} from '../queue/queue.constants';
import { QueueModule } from '../queue/queue.module';
import { OrdersModule } from '../orders/orders.module';
import { TranslationsModule } from '../translations/translations.module';
import { ResendModule } from '../resend/resend.module';
import { OpenAIModule } from '../openai/openai.module';
import { ZipModule } from '../zip/zip.module';
import { ActivityLogModule } from '../activity-log/activity-log.module';
import { TokenizerService } from './services/tokenizer.service';
import { FormatDetectorService } from './services/format-detector.service';
import { NestedJsonHandlerService } from './services/nested-json-handler.service';
import { IcuParserService } from './services/icu-parser.service';
import { NamespaceMergeService } from './services/namespace-merge.service';
import { FileProcessorWorker } from './processors/file-processor.worker';
import { TranslationSchedulerWorker } from './processors/translation-scheduler.worker';
import { TranslatorWorker } from './processors/translator.worker';
import { ZipperWorker } from './processors/zipper.worker';
import { AllConfigType } from '../config/config.type';
import {
  parseWorkerType,
  shouldEnableWorker,
  WorkerType,
} from '../config/worker-type.enum';

// Parse WORKER_TYPE at module load time for conditional provider registration
const workerType = parseWorkerType(process.env.WORKER_TYPE);

/**
 * Get the list of worker providers based on WORKER_TYPE env var.
 * This allows running specific workers in isolation for scaling.
 *
 * WORKER_TYPE values:
 * - file-processor: Only FileProcessorWorker
 * - translation-scheduler: Only TranslationSchedulerWorker (future)
 * - translator: Only TranslatorWorker (future)
 * - zipper: Only ZipperWorker (future)
 * - all: All workers (default for MVP)
 */
function getWorkerProviders() {
  const providers: any[] = [
    TokenizerService,
    FormatDetectorService,
    NestedJsonHandlerService,
    IcuParserService,
    NamespaceMergeService,
  ];

  if (shouldEnableWorker(WorkerType.FileProcessor, workerType)) {
    providers.push(FileProcessorWorker);
  }

  if (shouldEnableWorker(WorkerType.TranslationScheduler, workerType)) {
    providers.push(TranslationSchedulerWorker);
  }

  if (shouldEnableWorker(WorkerType.Translator, workerType)) {
    providers.push(TranslatorWorker);
  }

  if (shouldEnableWorker(WorkerType.Zipper, workerType)) {
    providers.push(ZipperWorker);
  }

  return providers;
}

/**
 * Standalone module for the worker process (ROLE=worker).
 * Loaded by main.ts when starting BullMQ workers; no HTTP server.
 *
 * Supports WORKER_TYPE env for running specific workers:
 * - file-processor, translation-scheduler, translator, zipper, all
 */
@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
      load: [
        databaseConfig,
        appConfig,
        resendConfig,
        queueConfig,
        openaiConfig,
        fileConfig,
      ],
      envFilePath: ['.env'],
    }),
    TypeOrmModule.forRootAsync({
      useClass: TypeOrmConfigService,
      dataSourceFactory: async (options: DataSourceOptions) => {
        return new DataSource(options).initialize();
      },
    }),
    BullModule.forRootAsync({
      useFactory: (config: ConfigService<AllConfigType>) => {
        const redisUrl = config.getOrThrow('queue.redisUrl', { infer: true });
        const prefix = config.get('queue.prefix', { infer: true });
        return {
          connection: buildQueueConnectionFromUrl(redisUrl),
          ...(prefix ? { prefix } : {}),
          defaultJobOptions: {
            removeOnComplete: { count: 10 },
            removeOnFail: { count: 20, age: 3600 },
          },
        };
      },
      inject: [ConfigService],
    }),
    BullModule.registerQueue(
      { name: DEAD_LETTER_QUEUE },
      { name: FILE_PROCESSING_QUEUE },
      { name: TRANSLATION_SCHEDULER_QUEUE },
      { name: TRANSLATION_QUEUE },
      { name: ZIP_GENERATION_QUEUE },
    ),
    QueueModule,
    OrdersModule,
    TranslationsModule,
    ResendModule,
    OpenAIModule,
    ZipModule,
    ActivityLogModule,
  ],
  providers: getWorkerProviders(),
})
export class WorkersModule implements OnModuleInit {
  private readonly logger = new Logger(WorkersModule.name);

  onModuleInit() {
    const serviceProviders = [
      TokenizerService,
      FormatDetectorService,
      NestedJsonHandlerService,
      IcuParserService,
      NamespaceMergeService,
    ];
    const enabledWorkers = getWorkerProviders()
      .filter((p) => !serviceProviders.includes(p))
      .map((p) => p.name);

    this.logger.log(
      `Workers module initialized with WORKER_TYPE=${workerType}`,
    );
    this.logger.log(`Enabled workers: ${enabledWorkers.join(', ') || 'none'}`);
  }
}
