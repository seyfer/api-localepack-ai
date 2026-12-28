import { InjectQueue, Processor } from '@nestjs/bullmq';
import { Job, Queue } from 'bullmq';
import { Inject, Injectable, Logger } from '@nestjs/common';

import {
  DEAD_LETTER_QUEUE,
  TRANSLATION_QUEUE,
  ZIP_GENERATION_QUEUE,
} from '../../queue/queue.constants';
import {
  ORDER_REPOSITORY,
  OrderRepository,
} from '../../orders/infrastructure/persistence/order.repository';
import {
  TRANSLATION_REPOSITORY,
  TranslationRepository,
} from '../../translations/infrastructure/persistence/translation.repository';
import {
  BulkCacheLookupResult,
  TranslationCacheService,
} from '../../translations/translation-cache.service';
import { ChromeMessage, OpenAIService } from '../../openai/openai.service';
import { TranslationJobData } from './translation-scheduler.worker';
import { OrderStatus } from '../../orders/domain/order-status.enum';
import { FormatType } from '../../orders/domain/format-type.enum';
import { getFormatConfig } from '../../orders/domain/format-config';
import { IcuParserService } from '../services/icu-parser.service';
import { ResendService } from '../../resend/resend.service';
import { ActivityLogService } from '../../activity-log/activity-log.service';
import { ActivityType } from '../../activity-log/domain/activity-log';
import { BaseBullmqWorker } from './base-bullmq.worker';

const translatorConcurrency =
  Number.parseInt(process.env.TRANSLATOR_CONCURRENCY ?? '5', 10) || 5;
const translationRateLimitMax =
  Number.parseInt(process.env.TRANSLATION_RATE_LIMIT_MAX ?? '0', 10) || 0;
const translationRateLimitDurationMs =
  Number.parseInt(process.env.TRANSLATION_RATE_LIMIT_DURATION_MS ?? '0', 10) ||
  0;
const translatorWorkerOptions =
  translationRateLimitMax > 0 && translationRateLimitDurationMs > 0
    ? {
        concurrency: translatorConcurrency,
        lockDuration: 300_000,
        stalledInterval: 300_000,
        drainDelay: 20_000,
        limiter: {
          max: translationRateLimitMax,
          duration: translationRateLimitDurationMs,
        },
      }
    : {
        concurrency: translatorConcurrency,
        lockDuration: 300_000,
        stalledInterval: 300_000,
        drainDelay: 20_000,
      };

export interface TranslatorJobResult {
  translatedCount: number;
  cachedCount: number;
  newCount: number;
  allChunksComplete: boolean;
  allLanguagesComplete: boolean;
}

@Processor(TRANSLATION_QUEUE, translatorWorkerOptions)
@Injectable()
export class TranslatorWorker extends BaseBullmqWorker {
  private readonly logger = new Logger(TranslatorWorker.name);

  constructor(
    @Inject(ORDER_REPOSITORY)
    private readonly orderRepository: OrderRepository,
    @Inject(TRANSLATION_REPOSITORY)
    private readonly translationRepository: TranslationRepository,
    private readonly translationCacheService: TranslationCacheService,
    private readonly openaiService: OpenAIService,
    @InjectQueue(ZIP_GENERATION_QUEUE)
    private readonly zipperQueue: Queue,
    @InjectQueue(DEAD_LETTER_QUEUE)
    private readonly deadLetterQueue: Queue,
    private readonly resendService: ResendService,
    private readonly activityLogService: ActivityLogService,
    private readonly icuParserService: IcuParserService,
  ) {
    super(TranslatorWorker.name, TRANSLATION_QUEUE);
  }

  async process(
    job: Job<TranslationJobData, TranslatorJobResult>,
  ): Promise<TranslatorJobResult> {
    const {
      orderUUID,
      orderId,
      targetLanguage,
      chunkIndex,
      totalChunks,
      keys,
      sourceLanguage,
      chunkContent,
      formatType = FormatType.CHROME,
      hasICU = false,
      extensionName = null,
      translateExtensionName = true,
    } = job.data;

    this.logger.log(
      `Translating chunk ${chunkIndex + 1}/${totalChunks} for order ${orderUUID} to ${targetLanguage}`,
    );

    try {
      // Guard: skip processing if order is in a terminal state
      const order = await this.orderRepository.findById(orderId);
      if (
        order?.status === OrderStatus.CANCELED ||
        order?.status === OrderStatus.REFUNDED
      ) {
        this.logger.log(
          `Order ${orderUUID} is ${order.status}, skipping translation`,
        );
        return {
          translatedCount: 0,
          cachedCount: 0,
          newCount: 0,
          allChunksComplete: false,
          allLanguagesComplete: false,
        };
      }

      // 1. Build source texts map from embedded chunk content
      const sourceTexts = new Map<string, string>();
      for (const [key, msg] of Object.entries(chunkContent)) {
        sourceTexts.set(key, msg.message || '');
      }

      // 3. Check cache for existing translations
      const cacheResult =
        await this.translationCacheService.getTranslationsBulk(
          sourceTexts,
          targetLanguage,
          sourceLanguage,
        );

      if (
        cacheResult.hits.size > 0 &&
        (formatType === FormatType.NEXT_INTL ||
          formatType === FormatType.SIMPLE_JSON)
      ) {
        await this.repairCachedIcuQuoteEscaping(
          orderUUID,
          targetLanguage,
          chunkContent,
          cacheResult,
        );
      }

      const cachedCount = cacheResult.hits.size;
      let newCount = 0;

      // 4. Build content for keys that need translation
      const keysToTranslate = cacheResult.misses;
      const contentToTranslate: Record<string, ChromeMessage> = {};

      for (const key of keysToTranslate) {
        if (chunkContent[key]) {
          contentToTranslate[key] = chunkContent[key];
        }
      }

      // 5. Translate missing keys via OpenAI
      let translatedContent: Record<string, ChromeMessage> = {};

      if (Object.keys(contentToTranslate).length > 0) {
        this.logger.debug(
          `Translating ${Object.keys(contentToTranslate).length} keys via OpenAI`,
        );

        translatedContent = await this.translateBatchWithSplitRetry({
          orderUUID,
          chunkIndex,
          totalChunks,
          content: contentToTranslate,
          sourceLanguage,
          targetLanguage,
          formatType,
          strictNonEnglish: false,
          extensionName,
          translateExtensionName,
        });

        newCount = Object.keys(translatedContent).length;

        if (
          formatType === FormatType.NEXT_INTL ||
          formatType === FormatType.SIMPLE_JSON
        ) {
          this.repairIcuQuoteEscaping(
            orderUUID,
            targetLanguage,
            chunkContent,
            translatedContent,
          );
        }

        if (hasICU) {
          this.validateIcuTranslations(
            orderUUID,
            targetLanguage,
            chunkContent,
            translatedContent,
          );
        }

        const formatConfig = getFormatConfig(formatType);
        if (formatConfig.charLimits) {
          this.enforceCharLimits(
            orderUUID,
            targetLanguage,
            translatedContent,
            formatConfig.charLimits,
          );
        }

        await this.persistTranslatedContentToCache(
          translatedContent,
          sourceTexts,
          targetLanguage,
          sourceLanguage,
          cacheResult,
        );
      }

      await this.retrySuspiciousUnchangedValues({
        orderUUID,
        keys,
        sourceLanguage,
        targetLanguage,
        sourceTexts,
        chunkContent,
        formatType,
        translatedContent,
        cacheResult,
        extensionName,
        translateExtensionName,
      });

      // 7. Update OrderTranslation records — fetch only this chunk's rows by key
      const orderTranslations =
        await this.translationRepository.findOrderTranslationsByKeys(
          orderUUID,
          targetLanguage,
          keys,
        );

      const otByKey = new Map(orderTranslations.map((t) => [t.messageKey, t]));

      const bulkUpdates: Array<{
        id: number;
        isTranslated: boolean;
        translationCacheId?: number;
      }> = [];

      for (const key of keys) {
        const record = otByKey.get(key);
        if (record && !record.isTranslated) {
          const cacheId = cacheResult.cacheEntries.get(key);
          if (cacheId === undefined) {
            this.logger.warn(
              `Missing translation cache link for key "${key}" in order ${orderUUID} [${targetLanguage}]. Keeping row as pending to avoid source fallback being treated as translated.`,
            );
            continue;
          }
          bulkUpdates.push({
            id: record.id,
            isTranslated: true,
            translationCacheId: cacheId,
          });
        }
      }

      await this.translationRepository.updateOrderTranslationsBulk(bulkUpdates);

      // 8. Check if all chunks for this language are done (single aggregate query)
      const { total, translated } =
        await this.translationRepository.countTranslationsByOrderId(orderId);

      const allComplete = total > 0 && total === translated;

      this.logger.log(
        `Chunk ${chunkIndex + 1}/${totalChunks} complete for ${targetLanguage}: ` +
          `${cachedCount} cached, ${newCount} new. Progress: ${translated}/${total}`,
      );

      // 9. If ALL translations for the order are done, log and queue ZIP generation
      if (allComplete) {
        this.logger.log(
          `All translations complete for order ${orderUUID}. Queuing ZIP generation.`,
        );

        await this.activityLogService.log({
          action: ActivityType.TRANSLATION_COMPLETED,
          metadata: { orderUUID, totalTranslated: translated },
        });

        await this.zipperQueue.add(
          `zip-${orderUUID}`,
          {
            orderUUID,
            orderId,
          },
          {
            jobId: `zip-${orderUUID}`,
            attempts: 5,
            backoff: {
              type: 'exponential',
              delay: 5000,
            },
          },
        );
      }

      return {
        translatedCount: bulkUpdates.length,
        cachedCount,
        newCount,
        allChunksComplete: chunkIndex + 1 === totalChunks,
        allLanguagesComplete: allComplete,
      };
    } catch (error) {
      this.logger.error(
        `Error translating chunk ${chunkIndex + 1} for order ${orderUUID}:`,
        error,
      );

      await this.activityLogService.log({
        action: ActivityType.TRANSLATION_FAILED,
        metadata: {
          orderUUID,
          chunkIndex,
          targetLanguage,
          error: (error as Error)?.message,
        },
      });

      await this.handleJobFailure(job, error);
      throw error;
    }
  }

  private isFinalAttempt(job: Job): boolean {
    const maxAttempts = job.opts.attempts || 1;
    return job.attemptsMade + 1 >= maxAttempts;
  }

  private async handleJobFailure(
    job: Job<TranslationJobData, TranslatorJobResult>,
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
        queueName: TRANSLATION_QUEUE,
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

  private async repairCachedIcuQuoteEscaping(
    orderUUID: string,
    targetLanguage: string,
    chunkContent: Record<string, ChromeMessage>,
    cacheResult: BulkCacheLookupResult,
  ): Promise<void> {
    const cacheUpdates: Array<{
      id: number;
      language: string;
      translation: string;
    }> = [];

    for (const [key, cachedTranslation] of cacheResult.hits) {
      const sourceMsg = chunkContent[key];
      if (!sourceMsg?.message || !cachedTranslation) continue;

      const { repaired, fixes } = this.icuParserService.repairQuoteEscaping(
        sourceMsg.message,
        cachedTranslation,
      );

      if (fixes.length > 0) {
        cacheResult.hits.set(key, repaired);
        this.logger.warn(
          `Repaired cached ICU quote escaping for key "${key}" in order ${orderUUID} [${targetLanguage}]: ${fixes.join(', ')}`,
        );

        const cacheId = cacheResult.cacheEntries.get(key);
        if (cacheId !== undefined) {
          cacheUpdates.push({
            id: cacheId,
            language: targetLanguage,
            translation: repaired,
          });
        }
      }
    }

    if (cacheUpdates.length > 0) {
      try {
        await this.translationCacheService.updateCacheTranslationsBulk(
          cacheUpdates,
        );
        this.logger.log(
          `Updated ${cacheUpdates.length} cached translations with ICU escaping repairs for order ${orderUUID} [${targetLanguage}]`,
        );
      } catch (error) {
        this.logger.error(
          `Failed to persist ICU escaping repairs to cache for order ${orderUUID}:`,
          error,
        );
      }
    }
  }

  private repairIcuQuoteEscaping(
    orderUUID: string,
    targetLanguage: string,
    chunkContent: Record<string, ChromeMessage>,
    translatedContent: Record<string, ChromeMessage>,
  ): void {
    for (const [key, msg] of Object.entries(translatedContent)) {
      const sourceMsg = chunkContent[key];
      if (!sourceMsg?.message || !msg.message) continue;

      const { repaired, fixes } = this.icuParserService.repairQuoteEscaping(
        sourceMsg.message,
        msg.message,
      );

      if (fixes.length > 0) {
        msg.message = repaired;
        this.logger.warn(
          `Repaired ICU quote escaping for key "${key}" in order ${orderUUID} [${targetLanguage}]: ${fixes.join(', ')}`,
        );
      }
    }
  }

  private validateIcuTranslations(
    orderUUID: string,
    targetLanguage: string,
    chunkContent: Record<string, ChromeMessage>,
    translatedContent: Record<string, ChromeMessage>,
  ): void {
    for (const [key, msg] of Object.entries(translatedContent)) {
      const sourceMsg = chunkContent[key];
      if (
        sourceMsg?.message &&
        this.icuParserService.hasICU(sourceMsg.message)
      ) {
        const { valid, errors } = this.icuParserService.validate(
          sourceMsg.message,
          msg.message,
        );
        if (!valid) {
          this.logger.warn(
            `ICU structure mismatch for key "${key}" in order ${orderUUID} [${targetLanguage}]: ${errors.join(', ')}`,
          );
        }
      }
    }
  }

  /**
   * Truncate translated fields that exceed configured character limits.
   * Truncates at the last word boundary before the limit, appending "…" if shortened.
   */
  private enforceCharLimits(
    orderUUID: string,
    targetLanguage: string,
    translatedContent: Record<string, ChromeMessage>,
    charLimits: Record<string, number>,
  ): void {
    for (const [key, limit] of Object.entries(charLimits)) {
      const msg = translatedContent[key];
      if (!msg?.message || msg.message.length <= limit) {
        continue;
      }

      const original = msg.message;
      const truncated = this.truncateAtWordBoundary(original, limit);
      msg.message = truncated;

      this.logger.warn(
        `"${key}" exceeded ${limit} chars (was ${original.length}) for order ${orderUUID} [${targetLanguage}]. Truncated to ${truncated.length} chars.`,
      );
    }
  }

  private truncateAtWordBoundary(text: string, maxLength: number): string {
    if (text.length <= maxLength) {
      return text;
    }

    const ellipsis = '…';
    const budget = maxLength - ellipsis.length;

    if (budget <= 0) {
      return text.substring(0, maxLength);
    }

    const lastSpace = text.lastIndexOf(' ', budget);
    const lastNewline = text.lastIndexOf('\n', budget);
    const breakPoint = Math.max(lastSpace, lastNewline);

    if (breakPoint > 0) {
      return text.substring(0, breakPoint).trimEnd() + ellipsis;
    }

    return text.substring(0, budget) + ellipsis;
  }

  private async persistTranslatedContentToCache(
    translatedContent: Record<string, ChromeMessage>,
    sourceTexts: Map<string, string>,
    targetLanguage: string,
    sourceLanguage: string,
    cacheResult: BulkCacheLookupResult,
  ): Promise<void> {
    const newTranslations = new Map<
      string,
      { sourceText: string; translation: string }
    >();
    for (const [key, msg] of Object.entries(translatedContent)) {
      const sourceText = sourceTexts.get(key) || '';
      newTranslations.set(key, {
        sourceText,
        translation: msg.message,
      });
    }

    const newCacheIds = await this.translationCacheService.setTranslationsBulk(
      newTranslations,
      targetLanguage,
      cacheResult.cacheEntries,
      sourceLanguage,
      cacheResult.canonicalSourceTexts,
    );

    for (const [key, id] of newCacheIds) {
      cacheResult.cacheEntries.set(key, id);
    }
  }

  /**
   * Tracks (cacheId|language) pairs that have already been retried in this
   * worker instance's lifetime to prevent repeated retranslation of the same
   * cache values across multiple jobs.
   */
  private readonly retriedCacheKeys = new Set<string>();

  private async retrySuspiciousUnchangedValues(params: {
    orderUUID: string;
    keys: string[];
    sourceLanguage: string;
    targetLanguage: string;
    sourceTexts: Map<string, string>;
    chunkContent: Record<string, ChromeMessage>;
    formatType: FormatType;
    translatedContent: Record<string, ChromeMessage>;
    cacheResult: BulkCacheLookupResult;
    extensionName?: string | null;
    translateExtensionName: boolean;
  }): Promise<void> {
    const {
      orderUUID,
      sourceLanguage,
      targetLanguage,
      sourceTexts,
      chunkContent,
      formatType,
      translatedContent,
      cacheResult,
      extensionName,
      translateExtensionName,
    } = params;

    if (sourceLanguage === targetLanguage) {
      return;
    }

    // Only evaluate freshly translated keys.
    // Cache hits should not trigger strict OpenAI retries on every reprocess run.
    const candidateKeys = Object.keys(translatedContent);
    if (candidateKeys.length === 0) {
      return;
    }

    const currentTranslations = new Map<string, string>();
    for (const key of candidateKeys) {
      const fresh = translatedContent[key]?.message;
      if (fresh !== undefined) {
        currentTranslations.set(key, fresh);
      }
    }

    const retryKeys = candidateKeys.filter((key) => {
      if (
        !this.needsUnchangedRetry(
          sourceTexts.get(key) ?? '',
          currentTranslations.get(key),
          sourceLanguage,
          targetLanguage,
        )
      ) {
        return false;
      }

      const cacheId = cacheResult.cacheEntries.get(key);
      if (cacheId !== undefined) {
        const marker = `${cacheId}|${targetLanguage}`;
        if (this.retriedCacheKeys.has(marker)) {
          return false;
        }
      }

      return true;
    });

    if (retryKeys.length === 0) {
      return;
    }

    // Mark these as retried before the call so concurrent jobs skip them
    for (const key of retryKeys) {
      const cacheId = cacheResult.cacheEntries.get(key);
      if (cacheId !== undefined) {
        this.retriedCacheKeys.add(`${cacheId}|${targetLanguage}`);
      }
    }

    const retryContent: Record<string, ChromeMessage> = {};
    for (const key of retryKeys) {
      if (chunkContent[key]) {
        retryContent[key] = chunkContent[key];
      }
    }

    const retriedContent = await this.translateBatchWithSplitRetry({
      orderUUID,
      chunkIndex: -1,
      totalChunks: -1,
      content: retryContent,
      sourceLanguage,
      targetLanguage,
      formatType,
      strictNonEnglish: true,
      extensionName,
      translateExtensionName,
    });

    const correctedTranslations = new Map<
      string,
      { sourceText: string; translation: string }
    >();

    for (const key of retryKeys) {
      const sourceText = sourceTexts.get(key) ?? '';
      const beforeRetry = currentTranslations.get(key) ?? sourceText;
      const retriedText = retriedContent[key]?.message ?? beforeRetry;

      if (retriedText !== beforeRetry) {
        correctedTranslations.set(key, {
          sourceText,
          translation: retriedText,
        });
        if (translatedContent[key]) {
          translatedContent[key].message = retriedText;
        }
        if (cacheResult.hits.has(key)) {
          cacheResult.hits.set(key, retriedText);
        }
      } else {
        this.logger.warn(
          `Translation remained unchanged after strict retry for key "${key}" in order ${orderUUID} [${targetLanguage}]`,
        );
      }
    }

    if (correctedTranslations.size > 0) {
      await this.translationCacheService.setTranslationsBulk(
        correctedTranslations,
        targetLanguage,
        cacheResult.cacheEntries,
        sourceLanguage,
        cacheResult.canonicalSourceTexts,
      );
    }
  }

  private needsUnchangedRetry(
    sourceText: string,
    translatedText: string | undefined,
    sourceLanguage: string,
    targetLanguage: string,
  ): boolean {
    if (!translatedText || sourceLanguage === targetLanguage) {
      return false;
    }
    const source = sourceText.trim();
    const translated = translatedText.trim();
    if (!source || source !== translated) {
      return false;
    }
    return !this.isAllowedUnchanged(source);
  }

  private isAllowedUnchanged(text: string): boolean {
    const value = text.trim();
    if (!value) {
      return true;
    }

    // Keep URLs, emails, placeholders, and ICU-like tokens untouched.
    if (
      /https?:\/\//i.test(value) ||
      /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value) ||
      /\{[^}]+\}/.test(value) ||
      /\{\{[^}]+\}\}/.test(value) ||
      /\$[A-Z0-9_]+\$/i.test(value) ||
      /\$\d+/.test(value)
    ) {
      return true;
    }

    // Standard acronyms / format labels / protocol-like values.
    if (
      /^[A-Z0-9][A-Z0-9\s\-_/.:()]*$/.test(value) ||
      /^[A-Za-z]\:$/.test(value) ||
      /^[a-z]+(?:[A-Z][a-z0-9]*)+$/.test(value)
    ) {
      return true;
    }

    return false;
  }

  private async translateBatchWithSplitRetry(params: {
    orderUUID: string;
    chunkIndex: number;
    totalChunks: number;
    content: Record<string, ChromeMessage>;
    sourceLanguage: string;
    targetLanguage: string;
    formatType: FormatType;
    strictNonEnglish: boolean;
    extensionName?: string | null;
    translateExtensionName: boolean;
  }): Promise<Record<string, ChromeMessage>> {
    const {
      orderUUID,
      chunkIndex,
      totalChunks,
      content,
      sourceLanguage,
      targetLanguage,
      formatType,
      strictNonEnglish,
      extensionName,
      translateExtensionName,
    } = params;

    const entries = Object.entries(content);
    if (entries.length === 0) {
      return {};
    }

    try {
      return await this.openaiService.translateBatch({
        content,
        sourceLanguage,
        targetLanguage,
        formatType,
        strictNonEnglish,
        extensionName,
        translateExtensionName,
      });
    } catch (error) {
      if (!this.isTimeoutError(error) || entries.length <= 1) {
        throw error;
      }

      const chunkLabel =
        chunkIndex >= 0 && totalChunks > 0
          ? `${chunkIndex + 1}/${totalChunks}`
          : 'strict-retry';

      this.logger.warn(
        `OpenAI timeout for order ${orderUUID}. chunk=${chunkLabel}, language=${targetLanguage}, batchSize=${entries.length}. Splitting batch and retrying.`,
      );

      const mid = Math.ceil(entries.length / 2);
      const leftContent = Object.fromEntries(entries.slice(0, mid));
      const rightContent = Object.fromEntries(entries.slice(mid));

      const left = await this.translateBatchWithSplitRetry({
        ...params,
        content: leftContent,
      });
      const right = await this.translateBatchWithSplitRetry({
        ...params,
        content: rightContent,
      });

      return {
        ...left,
        ...right,
      };
    }
  }

  private isTimeoutError(error: unknown): boolean {
    const err = error as { name?: string; message?: string } | null;
    const name = err?.name?.toLowerCase() ?? '';
    const message = err?.message?.toLowerCase() ?? '';
    return name.includes('timeout') || message.includes('timed out');
  }
}
