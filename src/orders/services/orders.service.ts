import {
  Injectable,
  Inject,
  BadRequestException,
  Logger,
  forwardRef,
  NotFoundException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createClient } from '@supabase/supabase-js';
import { encode } from 'gpt-tokenizer';
import {
  ORDER_REPOSITORY,
  OrderRepository,
} from '../infrastructure/persistence/order.repository';
import {
  TRANSLATION_REPOSITORY,
  TranslationRepository,
} from '../../translations/infrastructure/persistence/translation.repository';
import { FileUploadResponseDto } from '../dto/file-upload-response.dto';
import { CheckoutRequestDto } from '../dto/checkout-request.dto';
import { CheckoutResponseDto } from '../dto/checkout-response.dto';
import { TranslationsStatusResponseDto } from '../dto/translations-status-response.dto';
import { ZipStatusResponseDto } from '../dto/zip-status-response.dto';
import { DownloadResponseDto } from '../dto/download-response.dto';
import { OrderStatus } from '../domain/order-status.enum';
import { AllConfigType } from '../../config/config.type';
import { PricingService } from './pricing.service';
import { NextjsPricingService } from './nextjs-pricing.service';
import { OpenAIService } from '../../openai/openai.service';
import { FormatDetectorService } from '../../workers/services/format-detector.service';
import { NestedJsonHandlerService } from '../../workers/services/nested-json-handler.service';
import { FormatType } from '../domain/format-type.enum';
import { FileFormat } from '../domain/file-format.enum';
import { getFormatConfig } from '../domain/format-config';
import { UsersService } from '../../users/users.service';
import * as yaml from 'js-yaml';
import { StripeService } from '../../stripe/stripe.service';
import { STORAGE, getSourceFilePath } from '../constants/storage.constants';
import { getLanguageName } from '../../openai/constants/language-names.constant';
import { ZipService } from '../../zip/zip.service';
import { ActivityLogService } from '../../activity-log/activity-log.service';
import { ActivityType } from '../../activity-log/domain/activity-log';
import { NamespaceMergeService } from '../../workers/services/namespace-merge.service';

/**
 * Maximum tokens allowed for a single key's message.
 * A single key must fit in one OpenAI prompt with room for:
 * - system prompt (~300 tokens)
 * - user prompt overhead (~100 tokens)
 * - response (roughly same size as input)
 * Conservative limit for 128K-context models.
 */
const MAX_SINGLE_KEY_TOKENS = 30_000;

interface ValidationResult {
  isValid: boolean;
  errors: string[];
  keyCount: number;
  keys: string[];
}

@Injectable()
export class OrdersService {
  private readonly logger = new Logger(OrdersService.name);
  private readonly supabaseUrl: string;
  private readonly supabaseServiceRoleKey: string;
  private readonly userUploadBucket: string;

  constructor(
    @Inject(ORDER_REPOSITORY)
    private readonly orderRepository: OrderRepository,
    @Inject(TRANSLATION_REPOSITORY)
    private readonly translationRepository: TranslationRepository,
    private readonly configService: ConfigService<AllConfigType>,
    private readonly pricingService: PricingService,
    private readonly nextjsPricingService: NextjsPricingService,
    private readonly formatDetectorService: FormatDetectorService,
    private readonly nestedJsonHandlerService: NestedJsonHandlerService,
    private readonly openaiService: OpenAIService,
    private readonly usersService: UsersService,
    @Inject(forwardRef(() => StripeService))
    private readonly stripeService: StripeService,
    private readonly zipService: ZipService,
    private readonly activityLogService: ActivityLogService,
    private readonly namespaceMergeService: NamespaceMergeService,
  ) {
    this.supabaseUrl = this.configService.getOrThrow('file.supabaseUrl', {
      infer: true,
    });
    this.supabaseServiceRoleKey = this.configService.getOrThrow(
      'file.supabaseServiceRoleKey',
      { infer: true },
    );
    this.userUploadBucket = this.configService.getOrThrow(
      'file.awsS3BucketUserUpload',
      { infer: true },
    );
  }

  async processFileUpload(
    orderUUID: string,
    file: Express.Multer.File,
    extensionName?: string,
    declaredFormatType?: FormatType,
  ): Promise<FileUploadResponseDto> {
    // 0. Detect file format from extension
    const fileFormat = this.detectFileFormat(file.originalname);

    let parsedJson: Record<string, unknown>;
    let jsonBuffer: Buffer;

    if (fileFormat === FileFormat.YAML) {
      // Parse YAML → object → re-serialize as JSON for internal storage
      try {
        const yamlContent = file.buffer.toString('utf-8');
        const parsed = yaml.load(yamlContent);
        if (
          typeof parsed !== 'object' ||
          Array.isArray(parsed) ||
          parsed === null
        ) {
          return {
            success: false,
            isValid: false,
            errors: [
              'YAML file must contain a mapping (object), not a scalar or array',
            ],
          };
        }
        parsedJson = parsed as Record<string, unknown>;
        jsonBuffer = Buffer.from(JSON.stringify(parsedJson, null, 2), 'utf-8');
      } catch (error) {
        return {
          success: false,
          isValid: false,
          errors: [`Invalid YAML: ${(error as Error).message}`],
        };
      }
    } else {
      // 1. Parse and validate JSON (generic — must be a non-null object)
      const jsonValidation = this.validateJsonFile(file.buffer);
      if (!jsonValidation.isValid) {
        return {
          success: false,
          isValid: false,
          errors: jsonValidation.errors,
        };
      }
      parsedJson = JSON.parse(file.buffer.toString('utf-8')) as Record<
        string,
        unknown
      >;
      jsonBuffer = file.buffer;
    }

    // 2. Determine format: use declared type when provided, fall back to detection
    const formatDetection = this.formatDetectorService.detect(parsedJson);
    const { hasICU, nestingDepth, hasPluralisation } = formatDetection;
    const formatType = declaredFormatType ?? formatDetection.formatType;

    // 3. For Chrome format: apply existing strict key-level validation
    let keys: string[];
    let keyCount: number;

    const formatConfig = getFormatConfig(formatType);

    if (formatConfig.usesMessageShape) {
      const chromeValidation = this.validateMessagesJson(jsonBuffer);
      if (!chromeValidation.isValid) {
        return {
          success: false,
          isValid: false,
          errors: chromeValidation.errors,
        };
      }
      keys = chromeValidation.keys;
      keyCount = chromeValidation.keyCount;
    } else {
      const flat = this.nestedJsonHandlerService.flatten(parsedJson);
      keys = Object.keys(flat);
      keyCount = keys.length;

      if (keyCount === 0) {
        return {
          success: false,
          isValid: false,
          errors: ['No translatable strings found in the uploaded file'],
        };
      }
    }

    // 4. Detect source language
    const sampleText = this.extractSampleTextFromKeys(parsedJson, keys);
    let detectedLanguage = 'en';
    try {
      detectedLanguage = await this.openaiService.detectLanguage(sampleText);
      this.logger.log(`Detected source language: ${detectedLanguage}`);
    } catch (error) {
      this.logger.warn(
        `Language detection failed, defaulting to English: ${(error as Error).message}`,
      );
    }

    // 5. Upload to Supabase Storage with language-based filename
    const storagePath = getSourceFilePath(orderUUID, detectedLanguage);
    const supabase = createClient(
      this.supabaseUrl,
      this.supabaseServiceRoleKey,
    );

    const { error: uploadError } = await supabase.storage
      .from(this.userUploadBucket)
      .upload(storagePath, jsonBuffer, {
        contentType: 'application/json',
        upsert: true,
      });

    if (uploadError) {
      this.logger.error(`Failed to upload file: ${uploadError.message}`);
      throw new BadRequestException('FILE_UPLOAD_FAILED');
    }

    // 6. Create or update Order
    let order = await this.orderRepository.findByUuid(orderUUID);
    const orderCreated = !order;

    if (!order) {
      order = await this.orderRepository.create({
        uuid: orderUUID,
        status: OrderStatus.CREATED,
        email: '',
        sourceLanguage: detectedLanguage,
        extensionName: extensionName || null,
        formatType,
        fileFormat,
        hasICU,
        nestingDepth,
        hasPluralisation,
      });

      await this.activityLogService.log({
        action: ActivityType.ORDER_CREATED,
        metadata: { orderUUID, formatType },
      });
    } else {
      order = await this.orderRepository.update(order.id, {
        sourceLanguage: detectedLanguage,
        extensionName: extensionName || order.extensionName,
        tokenCount: null,
        pricePerLanguage: null,
        formatType,
        fileFormat,
        hasICU,
        nestingDepth,
        hasPluralisation,
      });
    }

    // 7. Save extracted keys
    const existingKeys = await this.orderRepository.findOrderKeysByOrderId(
      order.id,
    );
    if (existingKeys) {
      await this.orderRepository.deleteOrderKeys(existingKeys.id);
    }
    await this.orderRepository.createOrderKeys({
      orderId: order.id,
      orderUUID: order.uuid,
      keys,
    });

    // 8. Count tokens
    const tokenCount = formatConfig.usesMessageShape
      ? this.countTokens(jsonBuffer, keys)
      : this.countTokensFromFlat(parsedJson, keys);

    // 9. Calculate price per language (format-aware)
    const activePricingService =
      formatConfig.pricingStrategy === 'chrome'
        ? this.pricingService
        : this.nextjsPricingService;
    const pricePerLanguage = activePricingService.calculatePricePerLanguage(
      tokenCount,
      keyCount,
    );

    // 10. Update order with computed values
    await this.orderRepository.update(order.id, {
      tokenCount,
      pricePerLanguage: pricePerLanguage.toFixed(4),
    });

    // 11. Log file upload activity
    await this.activityLogService.log({
      userId: order.userId ?? null,
      action: orderCreated
        ? ActivityType.FILE_UPLOADED
        : ActivityType.FILE_REUPLOADED,
      metadata: {
        orderUUID: order.uuid,
        fileName: file.originalname,
        fileSize: file.size,
        keyCount,
        sourceLanguage: detectedLanguage,
        formatType,
      },
    });

    return {
      success: true,
      fileId: order.uuid,
      fileName: `${detectedLanguage}.json`,
      fileSize: file.size,
      keyCount,
      tokenCount,
      pricePerLanguage,
      baseFee: this.pricingService.getBaseFee(),
      detectedLanguage,
      isValid: true,
      orderCreated,
      detectedFormat: formatType,
      hasICU,
      nestingDepth,
      hasPluralisation,
    };
  }

  /**
   * Process multi-file namespace upload for i18next format.
   * Merges namespace files into a single virtual JSON, then delegates to
   * the standard file processing pipeline.
   */
  async processMultiFileUpload(
    orderUUID: string,
    files: Express.Multer.File[],
    extensionName?: string,
    declaredFormatType?: FormatType,
  ): Promise<FileUploadResponseDto> {
    if (files.length === 0) {
      throw new BadRequestException('FILE_REQUIRED');
    }

    const namespaceFiles = new Map<string, Record<string, unknown>>();
    const seenNamespaces = new Set<string>();

    for (const file of files) {
      const namespace = file.originalname.replace(/\.json$/i, '');

      if (seenNamespaces.has(namespace)) {
        return {
          success: false,
          isValid: false,
          errors: [`Duplicate namespace file: ${namespace}.json`],
        };
      }
      seenNamespaces.add(namespace);

      const validation = this.validateJsonFile(file.buffer);
      if (!validation.isValid) {
        return {
          success: false,
          isValid: false,
          errors: [
            `Invalid JSON in ${file.originalname}: ${validation.errors.join(', ')}`,
          ],
        };
      }

      const parsed = JSON.parse(file.buffer.toString('utf-8')) as Record<
        string,
        unknown
      >;
      namespaceFiles.set(namespace, parsed);
    }

    const namespaces = [...namespaceFiles.keys()];
    const merged = this.namespaceMergeService.merge(namespaceFiles);
    const mergedBuffer = Buffer.from(JSON.stringify(merged, null, 2), 'utf-8');

    const mergedFile: Express.Multer.File = {
      buffer: mergedBuffer,
      originalname: 'merged.json',
      fieldname: 'file',
      encoding: '7bit',
      mimetype: 'application/json',
      size: mergedBuffer.length,
      destination: '',
      filename: 'merged.json',
      path: '',
      stream: null as any,
    };

    const result = await this.processFileUpload(
      orderUUID,
      mergedFile,
      extensionName,
      declaredFormatType,
    );

    if (result.success) {
      const order = await this.orderRepository.findByUuid(orderUUID);
      if (order) {
        await this.orderRepository.update(order.id, { namespaces });

        const supabase = createClient(
          this.supabaseUrl,
          this.supabaseServiceRoleKey,
        );
        for (const file of files) {
          const namespace = file.originalname.replace(/\.json$/i, '');
          const namespacePath = `${orderUUID}/namespaces/${namespace}.json`;
          await supabase.storage
            .from(this.userUploadBucket)
            .upload(namespacePath, file.buffer, {
              contentType: 'application/json',
              upsert: true,
            });
        }
      }
      result.namespaces = namespaces;
    }

    return result;
  }

  private detectFileFormat(originalname: string): FileFormat {
    const ext = originalname
      .toLowerCase()
      .substring(originalname.lastIndexOf('.'));
    return ext === '.yaml' || ext === '.yml'
      ? FileFormat.YAML
      : FileFormat.JSON;
  }

  /**
   * Generic JSON validation: checks that the file is a valid, non-empty JSON object.
   * Used as a first-pass before format-specific validation.
   */
  private validateJsonFile(buffer: Buffer): ValidationResult {
    try {
      const content = buffer.toString('utf-8');
      const json = JSON.parse(content);

      if (typeof json !== 'object' || Array.isArray(json) || json === null) {
        return {
          isValid: false,
          errors: ['Root must be a JSON object'],
          keyCount: 0,
          keys: [],
        };
      }

      const keys = Object.keys(json);
      if (keys.length === 0) {
        return {
          isValid: false,
          errors: ['File must contain at least one key'],
          keyCount: 0,
          keys: [],
        };
      }

      return { isValid: true, errors: [], keyCount: keys.length, keys };
    } catch (e) {
      const error = e as Error;
      return {
        isValid: false,
        errors: [`Invalid JSON: ${error.message}`],
        keyCount: 0,
        keys: [],
      };
    }
  }

  private validateMessagesJson(buffer: Buffer): ValidationResult {
    const errors: string[] = [];
    const keys: string[] = [];
    let keyCount = 0;

    try {
      const content = buffer.toString('utf-8');
      const json = JSON.parse(content);

      if (typeof json !== 'object' || Array.isArray(json) || json === null) {
        errors.push('Root must be an object');
        return { isValid: false, errors, keyCount: 0, keys: [] };
      }

      for (const [key, value] of Object.entries(json)) {
        keyCount++;
        keys.push(key);

        if (typeof value !== 'object' || value === null) {
          errors.push(`Key "${key}": value must be an object`);
          continue;
        }

        const valueObj = value as Record<string, unknown>;
        if (!('message' in valueObj)) {
          errors.push(`Key "${key}": missing required "message" property`);
          continue;
        }

        const message = valueObj.message;
        if (typeof message === 'string' && message.length > 0) {
          const tokenCount = encode(message).length;
          if (tokenCount > MAX_SINGLE_KEY_TOKENS) {
            errors.push(
              `Key "${key}" is too long (${tokenCount.toLocaleString()} tokens, limit is ${MAX_SINGLE_KEY_TOKENS.toLocaleString()}). Please split this message into smaller keys.`,
            );
          }
        }
      }

      return {
        isValid: errors.length === 0,
        errors,
        keyCount,
        keys,
      };
    } catch (e) {
      const error = e as Error;
      return {
        isValid: false,
        errors: [`Invalid JSON: ${error.message}`],
        keyCount: 0,
        keys: [],
      };
    }
  }

  private countTokens(buffer: Buffer, keys: string[]): number {
    const content = buffer.toString('utf-8');
    const json = JSON.parse(content);

    let totalTokens = 0;
    for (const key of keys) {
      const value = json[key] as { message?: string };
      if (value?.message) {
        // Use gpt-tokenizer for accurate token counting
        totalTokens += encode(value.message).length;
      }
    }

    return totalTokens;
  }

  /**
   * Count tokens from flattened leaf strings (next-intl / simple-json formats).
   */
  private countTokensFromFlat(
    json: Record<string, unknown>,
    flatKeys: string[],
  ): number {
    const flat = this.nestedJsonHandlerService.flatten(json);
    let totalTokens = 0;
    for (const key of flatKeys) {
      const value = flat[key];
      if (value) {
        totalTokens += encode(value).length;
      }
    }
    return totalTokens;
  }

  /**
   * Extract sample text for language detection from any format.
   * Works with both Chrome format (message field) and flat/nested strings.
   */
  private extractSampleTextFromKeys(
    json: Record<string, unknown>,
    keys: string[],
  ): string {
    const flat = this.nestedJsonHandlerService.flatten(json);
    const sampleKeys = keys.slice(0, 10);
    const messages: string[] = [];

    for (const key of sampleKeys) {
      const flatValue = flat[key];
      if (flatValue) {
        messages.push(flatValue);
      } else {
        // Chrome format: key → { message: string }
        const value = json[key] as { message?: string } | undefined;
        if (value?.message) messages.push(value.message);
      }
    }

    return messages.join(' ');
  }

  /**
   * Extract a sample of text from the messages for language detection.
   * Takes the first 10 messages to get a representative sample.
   */
  private extractSampleText(buffer: Buffer, keys: string[]): string {
    const content = buffer.toString('utf-8');
    const json = JSON.parse(content);

    const sampleKeys = keys.slice(0, 10);
    const messages: string[] = [];

    for (const key of sampleKeys) {
      const value = json[key] as { message?: string };
      if (value?.message) {
        messages.push(value.message);
      }
    }

    return messages.join(' ');
  }

  async findByUuid(uuid: string) {
    return this.orderRepository.findByUuid(uuid);
  }

  /**
   * Get order enriched with file info from Supabase Storage.
   * Checks if the source file exists and returns its metadata.
   */
  async getOrderWithFileInfo(uuid: string) {
    const order = await this.orderRepository.findByUuid(uuid);
    if (!order) return null;

    let fileInfo: { fileName: string; fileSize: number } | null = null;

    // Only check Supabase if order has a source language (file was uploaded)
    if (order.sourceLanguage && order.tokenCount) {
      try {
        const supabase = createClient(
          this.supabaseUrl,
          this.supabaseServiceRoleKey,
        );

        const { data: files, error } = await supabase.storage
          .from(this.userUploadBucket)
          .list(uuid, { limit: 10 });

        if (!error && files) {
          // Find the source file (e.g., 'en.json')
          const sourceFileName = `${order.sourceLanguage}.json`;
          const sourceFile = files.find((f) => f.name === sourceFileName);
          if (sourceFile) {
            fileInfo = {
              fileName: sourceFileName,
              fileSize: sourceFile.metadata?.size ?? 0,
            };
          }
        }
      } catch (err) {
        this.logger.warn(
          `Failed to check Supabase file for order ${uuid}: ${(err as Error).message}`,
        );
        // Non-fatal: order restoration still works, just without file info
      }
    }

    return { ...order, fileInfo };
  }

  /**
   * Update order with payment information after successful Stripe checkout
   */
  async updateOrderPayment(
    orderId: number,
    data: {
      status: OrderStatus;
      stripeSessionId: string;
      stripePaymentIntentId: string;
      paidAt: Date;
    },
  ) {
    this.logger.log(`Updating order ${orderId} with payment info`);
    return this.orderRepository.update(orderId, data);
  }

  /**
   * Update order status
   */
  async updateOrderStatus(orderId: number, status: OrderStatus) {
    this.logger.log(`Updating order ${orderId} status to ${status}`);
    return this.orderRepository.update(orderId, { status });
  }

  /**
   * Find order by Stripe PaymentIntent ID (for webhook handling)
   */
  async findByStripePaymentIntentId(paymentIntentId: string) {
    return this.orderRepository.findByStripePaymentIntentId(paymentIntentId);
  }

  /**
   * Process checkout: validate price, create/find user, create Stripe session
   */
  async checkout(dto: CheckoutRequestDto): Promise<CheckoutResponseDto> {
    const {
      orderUUID,
      email,
      targetLanguages,
      displayPrice,
      hasPriority,
      formatType: dtoFormatType,
      outputStructure,
      translateExtensionName,
    } = dto;

    // 1. Find the order
    const order = await this.orderRepository.findByUuid(orderUUID);
    if (!order) {
      throw new BadRequestException('ORDER_NOT_FOUND');
    }

    // 2. Check if file was uploaded (order should have sourceLanguage set)
    if (!order.sourceLanguage) {
      throw new BadRequestException('FILE_NOT_UPLOADED');
    }

    // 3. Validate target languages (at least 1 required)
    if (!targetLanguages || targetLanguages.length === 0) {
      throw new BadRequestException('INVALID_LANGUAGES');
    }

    // 4. Resolve format type (prefer DTO value, fall back to stored order value)
    const effectiveFormatType =
      dtoFormatType ?? order.formatType ?? FormatType.CHROME;
    const formatConfig = getFormatConfig(effectiveFormatType);

    // 5. Calculate expected price on BE (format-aware)
    const pricePerLanguage = order.pricePerLanguage
      ? parseFloat(order.pricePerLanguage)
      : 0;

    let priceCalculation: { totalPrice: number };
    let priceValidation: {
      isValid: boolean;
      expectedPrice: number;
      difference: number;
    };

    if (formatConfig.pricingStrategy === 'nextjs') {
      priceCalculation = this.nextjsPricingService.calculateTotalPrice(
        pricePerLanguage,
        targetLanguages.length,
        hasPriority,
        order.hasICU,
      );
      priceValidation = this.nextjsPricingService.validatePrice(
        displayPrice,
        pricePerLanguage,
        targetLanguages.length,
        hasPriority,
        order.hasICU,
      );
    } else {
      priceCalculation = this.pricingService.calculateTotalPrice(
        pricePerLanguage,
        targetLanguages.length,
        hasPriority,
      );
      priceValidation = this.pricingService.validatePrice(
        displayPrice,
        pricePerLanguage,
        targetLanguages.length,
        hasPriority,
      );
    }

    // 6. Validate FE price matches BE calculation
    if (!priceValidation.isValid) {
      this.logger.warn(
        `Price mismatch for order ${orderUUID}: FE=${displayPrice}, BE=${priceCalculation.totalPrice}, diff=${priceValidation.difference}`,
      );
      throw new BadRequestException('PRICE_MISMATCH');
    }

    // 7. Create or find user by email
    const user = await this.usersService.createOrFindByEmail(email);

    // 8. Resolve output structure
    const effectiveOutputStructure =
      outputStructure ?? formatConfig.defaultOutputStructure;

    // 9. Update order with user, email, languages, pricing, and format info
    await this.orderRepository.update(order.id, {
      userId: user.id as number,
      email,
      targetLanguages,
      hasPriority,
      totalPrice: priceCalculation.totalPrice.toFixed(2),
      formatType: effectiveFormatType,
      outputStructure: effectiveOutputStructure,
      ...(translateExtensionName !== undefined && { translateExtensionName }),
    });

    // 10. Create Stripe checkout session
    const languageCount = targetLanguages.length;
    const description = `${formatConfig.checkoutLabel} Translation - ${languageCount} language${languageCount > 1 ? 's' : ''}${hasPriority ? ' (Priority)' : ''}${order.hasICU ? ' (ICU)' : ''}`;

    const stripeSession = await this.stripeService.createCheckoutSession({
      orderUUID,
      email,
      amount: priceCalculation.totalPrice,
      description,
      successUrl: dto.successUrl,
      cancelUrl: dto.cancelUrl,
    });

    this.logger.log(
      `Checkout session created for order ${orderUUID}: ${stripeSession.sessionId}`,
    );

    await this.activityLogService.log({
      userId: user.id as number,
      action: ActivityType.CHECKOUT_STARTED,
      metadata: {
        orderUUID,
        targetLanguages,
        totalPrice: priceCalculation.totalPrice,
        hasPriority,
      },
    });

    return {
      success: true,
      sessionId: stripeSession.sessionId,
      checkoutUrl: stripeSession.checkoutUrl,
    };
  }

  async getTranslationsStatus(
    orderUUID: string,
  ): Promise<TranslationsStatusResponseDto> {
    const order = await this.orderRepository.findByUuid(orderUUID);
    if (!order) {
      throw new BadRequestException('ORDER_NOT_FOUND');
    }

    const targetLanguages = order.targetLanguages ?? [];

    // Use lightweight GROUP BY query instead of loading all rows with
    // their translationCache relations (which caused OOM on large orders)
    const languageStats =
      targetLanguages.length > 0
        ? await this.translationRepository.getLanguageStatusByOrderUUID(
            orderUUID,
          )
        : [];

    const statsMap = new Map<string, { total: number; translated: number }>();
    for (const row of languageStats) {
      statsMap.set(row.language, {
        total: row.total,
        translated: row.translated,
      });
    }

    const languages = targetLanguages.map((code) => {
      const stats = statsMap.get(code);
      let status: 'pending' | 'processing' | 'completed' = 'pending';

      if (stats && stats.total > 0) {
        if (stats.translated === stats.total) {
          status = 'completed';
        } else if (stats.translated > 0) {
          status = 'processing';
        }
      }

      return {
        code,
        name: getLanguageName(code),
        status,
      };
    });

    const completedLanguages = languages.filter(
      (language) => language.status === 'completed',
    ).length;

    return {
      orderStatus: order.status,
      completedLanguages,
      totalLanguages: targetLanguages.length,
      languages,
      error: order.errorMessage ?? null,
    };
  }

  async getZipStatus(orderUUID: string): Promise<ZipStatusResponseDto> {
    const order = await this.orderRepository.findByUuid(orderUUID);
    if (!order) {
      throw new BadRequestException('ORDER_NOT_FOUND');
    }

    return { isZipReady: order.isZipReady };
  }

  async getDownloadUrl(orderUUID: string): Promise<DownloadResponseDto> {
    const order = await this.orderRepository.findByUuid(orderUUID);
    if (!order) {
      throw new BadRequestException('ORDER_NOT_FOUND');
    }

    if (!order.isZipReady) {
      throw new NotFoundException('ZIP_NOT_READY');
    }

    const expiresInSeconds = 3600;
    const [downloadUrl, fileSize] = await Promise.all([
      this.zipService.getSignedDownloadUrl(orderUUID, expiresInSeconds),
      this.zipService.getZipFileSize(orderUUID),
    ]);

    if (!order.downloadedAt) {
      await this.orderRepository.update(order.id, {
        downloadedAt: new Date(),
      });
    }

    await this.activityLogService.log({
      userId: order.userId ?? null,
      action: ActivityType.ZIP_DOWNLOADED,
      metadata: { orderUUID },
    });

    return {
      downloadUrl,
      expiresAt: new Date(Date.now() + expiresInSeconds * 1000).toISOString(),
      fileName: STORAGE.ZIP_FILENAME,
      fileSize,
    };
  }
}
