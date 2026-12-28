import { InjectQueue, Processor } from '@nestjs/bullmq';
import { Job, Queue } from 'bullmq';
import { Inject, Injectable, Logger } from '@nestjs/common';

import {
  DEAD_LETTER_QUEUE,
  ZIP_GENERATION_QUEUE,
} from '../../queue/queue.constants';
import {
  ORDER_REPOSITORY,
  OrderRepository,
} from '../../orders/infrastructure/persistence/order.repository';
import { ZipService } from '../../zip/zip.service';
import { ResendService } from '../../resend/resend.service';
import { OrderStatus } from '../../orders/domain/order-status.enum';
import { FormatType } from '../../orders/domain/format-type.enum';
import { getFormatConfig } from '../../orders/domain/format-config';
import { ActivityLogService } from '../../activity-log/activity-log.service';
import { ActivityType } from '../../activity-log/domain/activity-log';
import { BaseBullmqWorker } from './base-bullmq.worker';

const zipperConcurrency =
  Number.parseInt(process.env.ZIPPER_CONCURRENCY ?? '1', 10) || 1;

export interface ZipperJobData {
  orderUUID: string;
  orderId: number;
}

export interface ZipperJobResult {
  zipPath: string;
  fileSize: number;
  languages: string[];
  emailSent: boolean;
}

@Processor(ZIP_GENERATION_QUEUE, {
  concurrency: zipperConcurrency,
  stalledInterval: 300_000,
  drainDelay: 20_000,
})
@Injectable()
export class ZipperWorker extends BaseBullmqWorker {
  private readonly logger = new Logger(ZipperWorker.name);

  constructor(
    @Inject(ORDER_REPOSITORY)
    private readonly orderRepository: OrderRepository,
    private readonly zipService: ZipService,
    private readonly resendService: ResendService,
    @InjectQueue(DEAD_LETTER_QUEUE)
    private readonly deadLetterQueue: Queue,
    private readonly activityLogService: ActivityLogService,
  ) {
    super(ZipperWorker.name, ZIP_GENERATION_QUEUE);
  }

  async process(
    job: Job<ZipperJobData, ZipperJobResult>,
  ): Promise<ZipperJobResult> {
    const { orderUUID, orderId } = job.data;
    this.logger.log(`Generating ZIP for order ${orderUUID}`);

    try {
      // 1. Fetch order to get target languages and source language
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
          `Order ${orderUUID} is ${order.status}, skipping ZIP generation`,
        );
        return {
          zipPath: '',
          fileSize: 0,
          languages: [],
          emailSent: false,
        };
      }

      const targetLanguages = order.targetLanguages || [];
      const sourceLanguage = order.sourceLanguage || 'en';

      if (targetLanguages.length === 0) {
        throw new Error(`Order ${orderUUID} has no target languages`);
      }

      // 2. Generate ZIP using ZipService (format-aware)
      const result = await this.zipService.generateZip(
        orderUUID,
        targetLanguages,
        sourceLanguage,
        order.outputStructure,
        order.formatType,
        order.namespaces,
        order.fileFormat,
      );

      // 3. Update Order as completed
      await this.orderRepository.update(orderId, {
        status: OrderStatus.COMPLETED,
        isZipReady: true,
        completedAt: new Date(),
      });

      this.logger.log(
        `Order ${orderUUID} completed: ZIP created at ${result.zipPath} (${result.fileSize} bytes)`,
      );

      await this.activityLogService.log({
        userId: order.userId ?? null,
        action: ActivityType.ZIP_GENERATED,
        metadata: {
          orderUUID,
          zipPath: result.zipPath,
          fileSize: result.fileSize,
          languages: result.languages,
        },
      });

      // 4. Send completion email
      let emailSent = false;
      if (order.email) {
        try {
          await this.sendCompletionEmail(
            order.email,
            orderUUID,
            targetLanguages,
            order.formatType,
          );
          emailSent = true;
          this.logger.log(`Completion email sent to ${order.email}`);

          await this.activityLogService.log({
            userId: order.userId ?? null,
            action: ActivityType.ORDER_COMPLETED_EMAIL_SENT,
            metadata: { orderUUID, email: order.email },
          });
        } catch (emailError) {
          // Log but don't fail the job if email fails
          this.logger.error(
            `Failed to send completion email to ${order.email}:`,
            emailError,
          );
        }
      }

      return {
        zipPath: result.zipPath,
        fileSize: result.fileSize,
        languages: result.languages,
        emailSent,
      };
    } catch (error) {
      this.logger.error(`Error generating ZIP for order ${orderUUID}:`, error);

      await this.activityLogService.log({
        action: ActivityType.ZIP_GENERATION_FAILED,
        metadata: {
          orderUUID,
          error: (error as Error)?.message,
        },
      });

      await this.handleJobFailure(job, error);
      throw error;
    }
  }

  private async sendCompletionEmail(
    email: string,
    orderUUID: string,
    languages: string[],
    formatType?: FormatType | null,
  ): Promise<void> {
    const subject = 'Your LocalePack translations are ready!';
    const languageList = languages.join(', ');
    const projectType = getFormatConfig(formatType).emailProjectType;

    // Simple HTML email template
    const html = `
      <div style="font-family: sans-serif; max-width: 600px; margin: 0 auto;">
        <h1 style="color: #333;">Your translations are ready! 🎉</h1>
        <p>Great news! Your ${projectType} have been translated into ${languages.length} language${languages.length > 1 ? 's' : ''}:</p>
        <p><strong>${languageList}</strong></p>
        <p>You can download your translated files from your order page:</p>
        <p>
          <a href="${process.env.FRONTEND_DOMAIN || 'https://localepack.app'}/order/${orderUUID}"
             style="display: inline-block; padding: 12px 24px; background-color: #4F46E5; color: white; text-decoration: none; border-radius: 6px;">
            Download Translations
          </a>
        </p>
        <p style="color: #666; font-size: 14px; margin-top: 24px;">
          The download link will expire in 1 hour. If it expires, you can always request a new link from your order page.
        </p>
        <hr style="border: none; border-top: 1px solid #eee; margin: 24px 0;" />
        <p style="color: #999; font-size: 12px;">
          This email was sent by LocalePack. If you didn't request this translation, please ignore this email.
        </p>
      </div>
    `;

    await this.resendService.sendMail({
      to: email,
      subject,
      html,
    });
  }

  private isFinalAttempt(job: Job): boolean {
    const maxAttempts = job.opts.attempts || 1;
    return job.attemptsMade + 1 >= maxAttempts;
  }

  private async handleJobFailure(
    job: Job<ZipperJobData, ZipperJobResult>,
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

        await this.activityLogService.log({
          action: ActivityType.ORDER_FAILED_EMAIL_SENT,
          metadata: { orderUUID, email: orderEmail, errorMessage },
        });
      } catch (emailError) {
        this.logger.error(
          `Failed to send failure email to ${orderEmail}:`,
          emailError,
        );
      }
    }

    try {
      await this.deadLetterQueue.add(`dlq-${orderUUID}-${Date.now()}`, {
        queueName: ZIP_GENERATION_QUEUE,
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
