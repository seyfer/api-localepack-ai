import { InjectQueue, Processor } from '@nestjs/bullmq';
import { Job, Queue } from 'bullmq';
import { Inject, Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createClient } from '@supabase/supabase-js';

import {
  DEAD_LETTER_QUEUE,
  TRANSLATION_QUEUE,
  TRANSLATION_SCHEDULER_QUEUE,
} from '../../queue/queue.constants';
import {
  STORAGE,
  getSourceFilePath,
} from '../../orders/constants/storage.constants';
import {
  ORDER_REPOSITORY,
  OrderRepository,
} from '../../orders/infrastructure/persistence/order.repository';
import {
  TRANSLATION_REPOSITORY,
  TranslationRepository,
} from '../../translations/infrastructure/persistence/translation.repository';
import { AllConfigType } from '../../config/config.type';
import { OrderStatus } from '../../orders/domain/order-status.enum';
import { ChromeMessage } from '../../openai/openai.service';
import { ResendService } from '../../resend/resend.service';
import { ActivityLogService } from '../../activity-log/activity-log.service';
import { ActivityType } from '../../activity-log/domain/activity-log';
import { NestedJsonHandlerService } from '../services/nested-json-handler.service';
import { FormatType } from '../../orders/domain/format-type.enum';
import { getFormatConfig } from '../../orders/domain/format-config';
import { BaseBullmqWorker } from './base-bullmq.worker';

const translationSchedulerConcurrency =
  Number.parseInt(process.env.TRANSLATION_SCHEDULER_CONCURRENCY ?? '1', 10) ||
  1;

/**
 * Maximum number of keys per translation chunk.
 * Keeps batches under OpenAI token limits and reduces timeout recursion depth
 * for keys with very long source texts (e.g. multi-paragraph SEO content).
 */
const MAX_KEYS_PER_CHUNK = 40;

export interface TranslationSchedulerJobData {
  orderUUID: string;
  orderId: number;
  targetLanguages?: string[];
  /** Epoch ms set by retry commands to force-fresh job IDs, bypassing BullMQ deduplication. */
  retryEpoch?: number;
}

export interface TranslationSchedulerResult {
  totalChunks: number;
  totalLanguages: number;
  jobsScheduled: number;
}

export interface TranslationJobData {
  orderUUID: string;
  orderId: number;
  targetLanguage: string;
  chunkIndex: number;
  totalChunks: number;
  keys: string[];
  sourceLanguage: string;
  chunkContent: Record<string, ChromeMessage>;
  formatType: FormatType;
  hasICU: boolean;
  /** App/extension/project name (for name-handling guidance in the prompt) */
  extensionName?: string | null;
  /** Whether to translate/adapt the app name (false = keep verbatim) */
  translateExtensionName: boolean;
}

@Processor(TRANSLATION_SCHEDULER_QUEUE, {
  concurrency: translationSchedulerConcurrency,
  stalledInterval: 300_000,
  drainDelay: 20_000,
})
@Injectable()
export class TranslationSchedulerWorker extends BaseBullmqWorker {
  private readonly logger = new Logger(TranslationSchedulerWorker.name);

  constructor(
    @Inject(ORDER_REPOSITORY)
    private readonly orderRepository: OrderRepository,
    @Inject(TRANSLATION_REPOSITORY)
    private readonly translationRepository: TranslationRepository,
    @InjectQueue(TRANSLATION_QUEUE)
    private readonly translationQueue: Queue,
    @InjectQueue(DEAD_LETTER_QUEUE)
    private readonly deadLetterQueue: Queue,
    private readonly configService: ConfigService<AllConfigType>,
    private readonly resendService: ResendService,
    private readonly activityLogService: ActivityLogService,
    private readonly nestedJsonHandlerService: NestedJsonHandlerService,
  ) {
    super(TranslationSchedulerWorker.name, TRANSLATION_SCHEDULER_QUEUE);
  }

  async process(
    job: Job<TranslationSchedulerJobData, TranslationSchedulerResult>,
  ): Promise<TranslationSchedulerResult> {
    const { orderUUID, orderId, retryEpoch } = job.data;
    this.logger.log(`Scheduling translations for order ${orderUUID}`);

    try {
      // 1. Fetch the order to get target languages and source language
      const order = await this.orderRepository.findById(orderId);
      if (!order) {
        throw new Error(`Order with id ${orderId} not found`);
      }

      // Guard: skip processing if order is in a terminal state
      if (
        order.status === OrderStatus.CANCELED ||
        order.status === OrderStatus.REFUNDED
      ) {
        this.logger.log(
          `Order ${orderUUID} is ${order.status}, skipping scheduling`,
        );
        return { totalChunks: 0, totalLanguages: 0, jobsScheduled: 0 };
      }

      const targetLanguages =
        job.data.targetLanguages && job.data.targetLanguages.length > 0
          ? job.data.targetLanguages
          : order.targetLanguages || [];
      const sourceLanguage = order.sourceLanguage || 'en';

      if (targetLanguages.length === 0) {
        throw new Error(`Order ${orderUUID} has no target languages`);
      }

      // 2. Update order status to IN_PROCESS
      await this.orderRepository.update(orderId, {
        status: OrderStatus.IN_PROCESS,
      });

      // 3. Download source file to get all keys
      const filePath = getSourceFilePath(orderUUID, sourceLanguage);
      const fileContent = await this.downloadFile(filePath);
      const parsedJson = JSON.parse(fileContent.toString('utf-8')) as Record<
        string,
        unknown
      >;

      const formatConfig = getFormatConfig(order.formatType);

      let content: Record<string, ChromeMessage>;
      let allKeys: string[];

      if (!formatConfig.usesMessageShape) {
        const flat = this.nestedJsonHandlerService.flatten(parsedJson);
        allKeys = Object.keys(flat);
        content = {};
        for (const [key, value] of Object.entries(flat)) {
          content[key] = { message: value };
        }
      } else {
        content = parsedJson as Record<string, ChromeMessage>;
        allKeys = Object.keys(content);
      }

      this.logger.log(
        `Order ${orderUUID}: ${allKeys.length} keys, ${targetLanguages.length} languages`,
      );

      // 4. Chunk keys into batches
      const chunks = this.chunkArray(allKeys, MAX_KEYS_PER_CHUNK);
      const totalChunks = chunks.length;

      this.logger.log(
        `Order ${orderUUID}: Split into ${totalChunks} chunks (max ${MAX_KEYS_PER_CHUNK} keys each)`,
      );

      // 5. Create OrderTranslation records and schedule jobs for each language × chunk
      let jobsScheduled = 0;
      const orderTranslationRecords: Array<{
        orderId: number;
        orderUUID: string;
        language: string;
        messageKey: string;
        isTranslated: boolean;
      }> = [];

      // Create OrderTranslation records for all keys × languages
      for (const targetLanguage of targetLanguages) {
        for (const key of allKeys) {
          orderTranslationRecords.push({
            orderId,
            orderUUID,
            language: targetLanguage,
            messageKey: key,
            isTranslated: false,
          });
        }
      }

      // Bulk insert all OrderTranslation records
      if (orderTranslationRecords.length > 0) {
        await this.translationRepository.createOrderTranslationsBulk(
          orderTranslationRecords,
        );
        this.logger.log(
          `Order ${orderUUID}: Created ${orderTranslationRecords.length} OrderTranslation records`,
        );
      }

      // 6. Schedule translation jobs for each language × chunk
      for (const targetLanguage of targetLanguages) {
        for (let chunkIndex = 0; chunkIndex < chunks.length; chunkIndex++) {
          const chunk = chunks[chunkIndex];

          const chunkContent: Record<string, ChromeMessage> = {};
          for (const key of chunk) {
            if (content[key]) chunkContent[key] = content[key];
          }

          const jobData: TranslationJobData = {
            orderUUID,
            orderId,
            targetLanguage,
            chunkIndex,
            totalChunks,
            keys: chunk,
            sourceLanguage,
            chunkContent,
            formatType: order.formatType ?? FormatType.CHROME,
            hasICU: order.hasICU ?? false,
            extensionName: order.extensionName ?? null,
            translateExtensionName: order.translateExtensionName ?? true,
          };

          const jobId = retryEpoch
            ? `translate-${orderUUID}-${targetLanguage}-${chunkIndex}-r${retryEpoch}`
            : `translate-${orderUUID}-${targetLanguage}-${chunkIndex}`;
          await this.translationQueue.add(jobId, jobData, {
            jobId,
            attempts: 5,
            backoff: {
              type: 'exponential',
              delay: 5000,
            },
            removeOnComplete: true,
          });

          jobsScheduled++;
        }
      }

      this.logger.log(
        `Order ${orderUUID}: Scheduled ${jobsScheduled} translation jobs`,
      );

      await this.activityLogService.log({
        userId: order.userId ?? null,
        action: ActivityType.TRANSLATION_STARTED,
        metadata: {
          orderUUID,
          targetLanguages,
          keyCount: allKeys.length,
          totalChunks,
          jobsScheduled,
        },
      });

      return {
        totalChunks,
        totalLanguages: targetLanguages.length,
        jobsScheduled,
      };
    } catch (error) {
      this.logger.error(
        `Error scheduling translations for order ${orderUUID}:`,
        error,
      );
      await this.handleJobFailure(job, error);
      throw error;
    }
  }

  private async downloadFile(filePath: string): Promise<Buffer> {
    const supabaseUrl = this.configService.getOrThrow('file.supabaseUrl', {
      infer: true,
    });
    const supabaseServiceRoleKey = this.configService.getOrThrow(
      'file.supabaseServiceRoleKey',
      { infer: true },
    );
    const bucket = STORAGE.USER_UPLOAD_BUCKET;

    const supabase = createClient(supabaseUrl, supabaseServiceRoleKey);
    const { data, error } = await supabase.storage
      .from(bucket)
      .download(filePath);

    if (error) {
      throw new Error(`Failed to download file ${filePath}: ${error.message}`);
    }
    if (!data) {
      throw new Error(`No data returned for file ${filePath}`);
    }

    const arrayBuffer = await data.arrayBuffer();
    return Buffer.from(arrayBuffer);
  }

  private chunkArray<T>(array: T[], size: number): T[][] {
    const chunks: T[][] = [];
    for (let i = 0; i < array.length; i += size) {
      chunks.push(array.slice(i, i + size));
    }
    return chunks;
  }

  private isFinalAttempt(job: Job): boolean {
    const maxAttempts = job.opts.attempts || 1;
    return job.attemptsMade + 1 >= maxAttempts;
  }

  private async handleJobFailure(
    job: Job<TranslationSchedulerJobData, TranslationSchedulerResult>,
    error: unknown,
  ): Promise<void> {
    const { orderId, orderUUID } = job.data;
    const err = error as Error;
    const errorMessage = err?.message ?? 'Unknown error';
    const maxAttempts = job.opts.attempts || 1;

    if (!this.isFinalAttempt(job)) {
      this.logger.warn(
        `Job ${job.id ?? 'unknown'} failed (attempt ${job.attemptsMade + 1}/${maxAttempts}), will retry. Order: ${orderUUID}`,
      );
      return;
    }

    this.logger.error(
      `Job ${job.id ?? 'unknown'} failed on final attempt (${job.attemptsMade + 1}/${maxAttempts}). Order: ${orderUUID}`,
    );

    let orderEmail: string | null = null;
    let shouldNotify = false;

    try {
      const order = await this.orderRepository.findById(orderId);
      orderEmail = order?.email ?? null;
      shouldNotify = !!orderEmail && order?.status !== OrderStatus.FAILED;
    } catch (lookupError) {
      this.logger.error(
        `Failed to load order ${orderUUID} for failure handling:`,
        lookupError,
      );
    }

    try {
      await this.orderRepository.update(orderId, {
        status: OrderStatus.FAILED,
        errorMessage,
      });
    } catch (updateError) {
      this.logger.error(
        `Failed to update order ${orderUUID} status to FAILED:`,
        updateError,
      );
    }

    if (shouldNotify && orderEmail) {
      try {
        await this.sendFailureEmail(orderEmail, orderUUID, errorMessage);
      } catch (emailError) {
        this.logger.error(
          `Failed to send failure email to ${orderEmail}:`,
          emailError,
        );
      }
    }

    try {
      await this.deadLetterQueue.add(`dlq-${orderUUID}-${Date.now()}`, {
        queueName: TRANSLATION_SCHEDULER_QUEUE,
        jobId: job.id,
        orderId,
        orderUUID,
        data: job.data,
        errorMessage,
        stack: err?.stack,
        attemptsMade: job.attemptsMade,
        timestamp: new Date().toISOString(),
      });
    } catch (dlqError) {
      this.logger.error(
        `Failed to enqueue dead letter job for order ${orderUUID}:`,
        dlqError,
      );
    }
  }

  private async sendFailureEmail(
    email: string,
    orderUUID: string,
    errorMessage: string,
  ): Promise<void> {
    const orderUrl = `${process.env.FRONTEND_DOMAIN || 'https://localepack.app'}/order/${orderUUID}`;
    const subject = 'Your LocalePack translation failed';
    const text = `We hit an issue while processing your translation order. Please try again or contact support. Order: ${orderUrl}. Error: ${errorMessage}`;

    const html = `
      <div style="font-family: sans-serif; max-width: 600px; margin: 0 auto;">
        <h1 style="color: #333;">Translation processing failed</h1>
        <p>We ran into an issue while processing your order.</p>
        <p><strong>Order:</strong> ${orderUUID}</p>
        <p><strong>Error:</strong> ${errorMessage}</p>
        <p>You can review your order and try again here:</p>
        <p>
          <a href="${orderUrl}" style="display: inline-block; padding: 12px 24px; background-color: #DC2626; color: white; text-decoration: none; border-radius: 6px;">
            View Order
          </a>
        </p>
        <p style="color: #666; font-size: 14px; margin-top: 24px;">
          If you need help, reply to this email or contact support.
        </p>
      </div>
    `;

    await this.resendService.sendMail({
      to: email,
      subject,
      text,
      html,
    });
  }
}
