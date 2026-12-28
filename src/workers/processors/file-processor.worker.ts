import { InjectQueue, Processor } from '@nestjs/bullmq';
import { Job, Queue } from 'bullmq';
import { Inject, Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createClient } from '@supabase/supabase-js';

import {
  DEAD_LETTER_QUEUE,
  FILE_PROCESSING_QUEUE,
} from '../../queue/queue.constants';
import { STORAGE } from '../../orders/constants/storage.constants';
import {
  ORDER_REPOSITORY,
  OrderRepository,
} from '../../orders/infrastructure/persistence/order.repository';
import { OrderStatus } from '../../orders/domain/order-status.enum';
import { TokenizerService } from '../services/tokenizer.service';
import { OpenAIService } from '../../openai/openai.service';
import { PricingService } from '../../orders/services/pricing.service';
import { NextjsPricingService } from '../../orders/services/nextjs-pricing.service';
import { FormatDetectorService } from '../services/format-detector.service';
import { NestedJsonHandlerService } from '../services/nested-json-handler.service';
import { getFormatConfig } from '../../orders/domain/format-config';
import { AllConfigType } from '../../config/config.type';
import { ResendService } from '../../resend/resend.service';
import { BaseBullmqWorker } from './base-bullmq.worker';

const fileProcessorConcurrency =
  Number.parseInt(process.env.FILE_PROCESSOR_CONCURRENCY ?? '1', 10) || 1;

export interface FileProcessingJobData {
  orderUUID: string;
  orderId: number;
  filePath: string;
  keyCount: number;
}

export interface FileProcessingResult {
  tokenCount: number;
  pricePerLanguage: number;
  detectedLanguage: string;
}

@Processor(FILE_PROCESSING_QUEUE, {
  concurrency: fileProcessorConcurrency,
  stalledInterval: 300_000,
  drainDelay: 20_000,
})
@Injectable()
export class FileProcessorWorker extends BaseBullmqWorker {
  private readonly logger = new Logger(FileProcessorWorker.name);

  constructor(
    private readonly tokenizerService: TokenizerService,
    private readonly openaiService: OpenAIService,
    @Inject(ORDER_REPOSITORY)
    private readonly orderRepository: OrderRepository,
    private readonly configService: ConfigService<AllConfigType>,
    private readonly pricingService: PricingService,
    private readonly nextjsPricingService: NextjsPricingService,
    private readonly formatDetectorService: FormatDetectorService,
    private readonly nestedJsonHandlerService: NestedJsonHandlerService,
    @InjectQueue(DEAD_LETTER_QUEUE)
    private readonly deadLetterQueue: Queue,
    private readonly resendService: ResendService,
  ) {
    super(FileProcessorWorker.name, FILE_PROCESSING_QUEUE);
  }

  async process(
    job: Job<FileProcessingJobData, FileProcessingResult>,
  ): Promise<FileProcessingResult> {
    const { orderUUID, orderId, filePath, keyCount } = job.data;
    this.logger.log(`Processing file for order ${orderUUID}`);

    try {
      const fileBuffer = await this.downloadFile(filePath);
      const parsedJson = JSON.parse(fileBuffer.toString('utf-8')) as Record<
        string,
        unknown
      >;

      // Use declared format from order when available, fall back to detection
      const order = await this.orderRepository.findById(orderId);
      const detection = this.formatDetectorService.detect(parsedJson);
      const formatType = order?.formatType ?? detection.formatType;
      const { hasICU, nestingDepth, hasPluralisation } = detection;

      const formatConfig = getFormatConfig(formatType);

      // Extract leaf strings and count tokens (format-aware)
      let totalTokens = 0;
      const messageTexts: string[] = [];

      if (formatConfig.usesMessageShape) {
        const chromeContent = parsedJson as Record<
          string,
          { message?: string }
        >;
        for (const value of Object.values(chromeContent)) {
          if (
            typeof value === 'object' &&
            value !== null &&
            'message' in value
          ) {
            const message = value.message ?? '';
            messageTexts.push(message);
            totalTokens += this.tokenizerService.countTokens(message);
          }
        }
      } else {
        const flat = this.nestedJsonHandlerService.flatten(parsedJson);
        for (const value of Object.values(flat)) {
          messageTexts.push(value);
          totalTokens += this.tokenizerService.countTokens(value);
        }
      }

      const sampleText = messageTexts.slice(0, 10).join(' ');
      let detectedLanguage = 'en';
      try {
        detectedLanguage = await this.openaiService.detectLanguage(sampleText);
      } catch (error) {
        this.logger.warn(
          `Language detection failed for order ${orderUUID}, defaulting to en: ${(error as Error).message}`,
        );
      }

      const activePricingService =
        formatConfig.pricingStrategy === 'chrome'
          ? this.pricingService
          : this.nextjsPricingService;
      const pricePerLanguage = activePricingService.calculatePricePerLanguage(
        totalTokens,
        keyCount,
      );

      await this.orderRepository.update(orderId, {
        tokenCount: totalTokens,
        pricePerLanguage: pricePerLanguage.toFixed(4),
        sourceLanguage: detectedLanguage,
        formatType,
        hasICU,
        nestingDepth,
        hasPluralisation,
      });

      this.logger.log(
        `File processed for order ${orderUUID}: ${totalTokens} tokens, detected: ${detectedLanguage}`,
      );

      return {
        tokenCount: totalTokens,
        pricePerLanguage,
        detectedLanguage,
      };
    } catch (error) {
      this.logger.error(`Error processing file for order ${orderUUID}:`, error);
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

  private isFinalAttempt(job: Job): boolean {
    const maxAttempts = job.opts.attempts || 1;
    return job.attemptsMade + 1 >= maxAttempts;
  }

  private async handleJobFailure(
    job: Job<FileProcessingJobData, FileProcessingResult>,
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
        queueName: FILE_PROCESSING_QUEUE,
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
