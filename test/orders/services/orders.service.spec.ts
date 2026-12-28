import { beforeEach, describe, it, expect, vi } from 'vitest';
import { Test, TestingModule } from '@nestjs/testing';
import { ConfigService } from '@nestjs/config';
import { BadRequestException, NotFoundException } from '@nestjs/common';
import { OrdersService } from '../../../src/orders/services/orders.service';
import { PricingService } from '../../../src/orders/services/pricing.service';
import { ORDER_REPOSITORY } from '../../../src/orders/infrastructure/persistence/order.repository';
import { TRANSLATION_REPOSITORY } from '../../../src/translations/infrastructure/persistence/translation.repository';
import { OpenAIService } from '../../../src/openai/openai.service';
import { UsersService } from '../../../src/users/users.service';
import { StripeService } from '../../../src/stripe/stripe.service';
import { ZipService } from '../../../src/zip/zip.service';
import { ActivityLogService } from '../../../src/activity-log/activity-log.service';
import { NextjsPricingService } from '../../../src/orders/services/nextjs-pricing.service';
import { FormatDetectorService } from '../../../src/workers/services/format-detector.service';
import { NestedJsonHandlerService } from '../../../src/workers/services/nested-json-handler.service';
import { NamespaceMergeService } from '../../../src/workers/services/namespace-merge.service';
import { OrderStatus } from '../../../src/orders/domain/order-status.enum';
import { ActivityType } from '../../../src/activity-log/domain/activity-log';
import { FormatType } from '../../../src/orders/domain/format-type.enum';

const mockSupabaseList = vi.hoisted(() =>
  vi.fn().mockResolvedValue({ data: [], error: null }),
);

vi.mock('@supabase/supabase-js', () => ({
  createClient: vi.fn(() => ({
    storage: {
      from: vi.fn(() => ({
        upload: vi.fn().mockResolvedValue({ error: null }),
        list: mockSupabaseList,
      })),
    },
  })),
}));

describe('OrdersService', () => {
  let service: OrdersService;
  let pricingService: PricingService;

  const mockOrderRepository = {
    create: vi.fn(),
    findByUuid: vi.fn(),
    findById: vi.fn(),
    update: vi.fn(),
    createOrderKeys: vi.fn(),
    findOrderKeysByOrderId: vi.fn(),
    deleteOrderKeys: vi.fn(),
    findAbandonedOrders: vi.fn(),
  };

  const mockTranslationRepository = {
    createOrderTranslation: vi.fn(),
    createOrderTranslationsBulk: vi.fn(),
    findOrderTranslationsByOrderId: vi.fn().mockResolvedValue([]),
    findOrderTranslationsByOrderUUID: vi.fn().mockResolvedValue([]),
    findOrderTranslationsByOrderUUIDAndLanguage: vi.fn().mockResolvedValue([]),
    getLanguageStatusByOrderUUID: vi.fn().mockResolvedValue([]),
    updateOrderTranslation: vi.fn(),
    updateOrderTranslationsBulk: vi.fn(),
    countTranslationsByOrderId: vi
      .fn()
      .mockResolvedValue({ total: 0, translated: 0 }),
    deleteOrderTranslationsByOrderUUID: vi.fn(),
    findCacheByHash: vi.fn(),
    findCacheByHashes: vi.fn().mockResolvedValue([]),
    createCache: vi.fn(),
    updateCacheTranslations: vi.fn(),
    updateCacheTranslationsBulk: vi.fn(),
    upsertCache: vi.fn(),
  };

  const mockOpenAIService = {
    detectLanguage: vi.fn().mockResolvedValue('en'),
  };

  const mockUsersService = {
    createOrFindByEmail: vi.fn().mockResolvedValue({ id: 123 }),
  };

  const mockStripeService = {
    createCheckoutSession: vi.fn().mockResolvedValue({
      sessionId: 'cs_test_123',
      checkoutUrl: 'https://checkout.stripe.com/test',
    }),
  };

  const mockZipService = {
    getSignedDownloadUrl: vi.fn(),
    getZipFileSize: vi.fn(),
  };

  const mockActivityLogService = {
    create: vi.fn(),
    log: vi.fn(),
  };

  const mockNextjsPricingService = {
    calculatePricePerLanguage: vi.fn().mockReturnValue(11.99),
    calculateTotalPrice: vi.fn().mockReturnValue({
      pricePerLanguage: 11.99,
      totalPrice: 23.98,
      languageCount: 2,
      baseFee: 0,
      priorityFee: 0,
    }),
    validatePrice: vi.fn().mockReturnValue({ valid: true }),
  };

  const mockFormatDetectorService = {
    detect: vi.fn().mockReturnValue({
      formatType: FormatType.CHROME,
      hasICU: false,
      nestingDepth: 1,
      hasPluralisation: false,
    }),
  };

  const mockNestedJsonHandlerService = {
    flatten: vi.fn().mockImplementation((obj: Record<string, unknown>) => {
      const result: Record<string, string> = {};
      for (const [key, value] of Object.entries(obj)) {
        if (typeof value === 'string') result[key] = value;
        else if (
          typeof value === 'object' &&
          value !== null &&
          'message' in value
        )
          result[key] = (value as { message: string }).message;
      }
      return result;
    }),
    unflatten: vi.fn().mockImplementation((obj: Record<string, string>) => obj),
  };

  const mockNamespaceMergeService = {
    merge: vi.fn().mockReturnValue({}),
    split: vi.fn().mockReturnValue(new Map()),
  };

  const mockConfigService = {
    get: vi.fn((key: string) => {
      const values: Record<string, string> = {
        'file.supabaseUrl': 'https://supabase.local',
        'file.supabaseServiceRoleKey': 'service-role-key',
        'file.awsS3BucketUserUpload': 'user_upload',
        'openai.model': 'gpt-5.2',
      };
      return values[key];
    }),
    getOrThrow: vi.fn((key: string) => {
      const values: Record<string, string> = {
        'file.supabaseUrl': 'https://supabase.local',
        'file.supabaseServiceRoleKey': 'service-role-key',
        'file.awsS3BucketUserUpload': 'user_upload',
      };
      const value = values[key];
      if (!value) throw new Error(`Missing config: ${key}`);
      return value;
    }),
  };

  beforeEach(async () => {
    vi.clearAllMocks();

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        OrdersService,
        PricingService,
        { provide: ORDER_REPOSITORY, useValue: mockOrderRepository },
        {
          provide: TRANSLATION_REPOSITORY,
          useValue: mockTranslationRepository,
        },
        { provide: OpenAIService, useValue: mockOpenAIService },
        { provide: UsersService, useValue: mockUsersService },
        { provide: StripeService, useValue: mockStripeService },
        { provide: ZipService, useValue: mockZipService },
        { provide: ActivityLogService, useValue: mockActivityLogService },
        { provide: NextjsPricingService, useValue: mockNextjsPricingService },
        { provide: FormatDetectorService, useValue: mockFormatDetectorService },
        {
          provide: NestedJsonHandlerService,
          useValue: mockNestedJsonHandlerService,
        },
        {
          provide: NamespaceMergeService,
          useValue: mockNamespaceMergeService,
        },
        { provide: ConfigService, useValue: mockConfigService },
      ],
    }).compile();

    module.useLogger(false);

    service = module.get<OrdersService>(OrdersService);
    pricingService = module.get<PricingService>(PricingService);
  });

  it('should be defined', () => {
    expect(service).toBeDefined();
  });

  // =========================================================================
  // processFileUpload
  // =========================================================================
  describe('processFileUpload', () => {
    const validMessages = {
      appName: { message: 'LocalePack' },
      signIn: { message: 'Sign in with Google' },
      welcome: { message: 'Your account is ready.' },
    };

    const makeFile = (content: string | object): Express.Multer.File =>
      ({
        buffer: Buffer.from(
          typeof content === 'string' ? content : JSON.stringify(content),
        ),
        originalname: 'messages.json',
        size: 1024,
      }) as Express.Multer.File;

    const makeYamlFile = (content: string): Express.Multer.File =>
      ({
        buffer: Buffer.from(content),
        originalname: 'locale.yaml',
        size: content.length,
      }) as Express.Multer.File;

    it('should process a valid messages.json and create an order', async () => {
      const orderUUID = 'test-uuid-1';
      mockOrderRepository.findByUuid.mockResolvedValue(null);
      mockOrderRepository.create.mockResolvedValue({
        id: 1,
        uuid: orderUUID,
        status: OrderStatus.CREATED,
      });
      mockOrderRepository.update.mockResolvedValue({
        id: 1,
        uuid: orderUUID,
      });
      mockOrderRepository.findOrderKeysByOrderId.mockResolvedValue(null);
      mockOrderRepository.createOrderKeys.mockResolvedValue({});

      const result = await service.processFileUpload(
        orderUUID,
        makeFile(validMessages),
        'LocalePack',
      );

      expect(result.success).toBe(true);
      expect(result.isValid).toBe(true);
      expect(result.keyCount).toBe(3);
      expect(result.tokenCount).toBeGreaterThan(0);
      expect(result.pricePerLanguage).toBeGreaterThan(0);
      expect(result.detectedLanguage).toBe('en');
      expect(result.fileId).toBe(orderUUID);
      expect(result.orderCreated).toBe(true);
      expect(mockOrderRepository.create).toHaveBeenCalled();
      expect(mockActivityLogService.log).toHaveBeenCalled();
    });

    it('should update an existing order on re-upload', async () => {
      const orderUUID = 'test-uuid-2';
      const existingOrder = {
        id: 5,
        uuid: orderUUID,
        status: OrderStatus.CREATED,
        extensionName: 'OldName',
      };
      mockOrderRepository.findByUuid.mockResolvedValue(existingOrder);
      mockOrderRepository.update.mockResolvedValue(existingOrder);
      mockOrderRepository.findOrderKeysByOrderId.mockResolvedValue({
        id: 10,
      });
      mockOrderRepository.deleteOrderKeys.mockResolvedValue(undefined);
      mockOrderRepository.createOrderKeys.mockResolvedValue({});

      const result = await service.processFileUpload(
        orderUUID,
        makeFile(validMessages),
        'NewName',
      );

      expect(result.success).toBe(true);
      expect(result.orderCreated).toBe(false);
      expect(mockOrderRepository.create).not.toHaveBeenCalled();
      expect(mockOrderRepository.update).toHaveBeenCalled();
      expect(mockOrderRepository.deleteOrderKeys).toHaveBeenCalledWith(10);
    });

    it('should return validation errors for invalid JSON', async () => {
      const result = await service.processFileUpload(
        'test-uuid-3',
        makeFile('{ invalid-json'),
      );

      expect(result.success).toBe(false);
      expect(result.isValid).toBe(false);
      expect(result.errors).toBeDefined();
      expect(result.errors![0]).toContain('Invalid JSON');
    });

    it('should return validation errors when root is not an object', async () => {
      const result = await service.processFileUpload(
        'test-uuid-4',
        makeFile('[1, 2, 3]'),
      );

      expect(result.success).toBe(false);
      expect(result.isValid).toBe(false);
      expect(result.errors![0]).toContain('Root must be a JSON object');
    });

    it('should return validation errors when keys lack "message" property', async () => {
      const invalidStructure = {
        appName: { text: 'Missing message prop' },
      };

      mockOrderRepository.findByUuid.mockResolvedValue(null);

      const result = await service.processFileUpload(
        'test-uuid-5',
        makeFile(invalidStructure),
      );

      expect(result.success).toBe(false);
      expect(result.isValid).toBe(false);
      expect(result.errors![0]).toContain(
        'missing required "message" property',
      );
    });

    it('should default to "en" when language detection fails', async () => {
      mockOpenAIService.detectLanguage.mockRejectedValueOnce(
        new Error('API error'),
      );
      mockOrderRepository.findByUuid.mockResolvedValue(null);
      mockOrderRepository.create.mockResolvedValue({
        id: 1,
        uuid: 'test-uuid-6',
        status: OrderStatus.CREATED,
      });
      mockOrderRepository.update.mockResolvedValue({ id: 1 });
      mockOrderRepository.findOrderKeysByOrderId.mockResolvedValue(null);
      mockOrderRepository.createOrderKeys.mockResolvedValue({});

      const result = await service.processFileUpload(
        'test-uuid-6',
        makeFile(validMessages),
      );

      expect(result.success).toBe(true);
      expect(result.detectedLanguage).toBe('en');
    });

    it('should detect YAML file format from .yaml extension', async () => {
      const yamlContent = 'greeting: Hello\nfarewell: Goodbye\n';
      const orderUUID = 'test-uuid-yaml';
      mockOrderRepository.findByUuid.mockResolvedValue(null);
      mockOrderRepository.create.mockResolvedValue({
        id: 1,
        uuid: orderUUID,
        status: OrderStatus.CREATED,
      });
      mockOrderRepository.update.mockResolvedValue({ id: 1, uuid: orderUUID });
      mockOrderRepository.findOrderKeysByOrderId.mockResolvedValue(null);
      mockOrderRepository.createOrderKeys.mockResolvedValue({});
      mockFormatDetectorService.detect.mockReturnValue({
        formatType: FormatType.SIMPLE_JSON,
        hasICU: false,
        nestingDepth: 1,
        hasPluralisation: false,
      });

      const result = await service.processFileUpload(
        orderUUID,
        makeYamlFile(yamlContent),
      );

      expect(result.success).toBe(true);
      expect(result.isValid).toBe(true);
      expect(result.keyCount).toBe(2);
    });

    it('should reject invalid YAML content', async () => {
      const invalidYaml = '{ invalid: yaml: content: [}';
      const result = await service.processFileUpload(
        'test-uuid-bad-yaml',
        makeYamlFile(invalidYaml),
      );

      expect(result.success).toBe(false);
      expect(result.isValid).toBe(false);
    });

    it('should reject YAML that parses to non-object', async () => {
      const nonObjectYaml = '- item1\n- item2\n';
      const result = await service.processFileUpload(
        'test-uuid-array-yaml',
        makeYamlFile(nonObjectYaml),
      );

      expect(result.success).toBe(false);
      expect(result.isValid).toBe(false);
    });

    it('should process YAML file with declared VUE_I18N format', async () => {
      const yamlContent =
        'message:\n  hello: "Hello, {name}!"\n  car: "car | cars"\n';
      const orderUUID = 'test-uuid-vue-yaml';
      mockOrderRepository.findByUuid.mockResolvedValue(null);
      mockOrderRepository.create.mockResolvedValue({
        id: 1,
        uuid: orderUUID,
        status: OrderStatus.CREATED,
      });
      mockOrderRepository.update.mockResolvedValue({ id: 1, uuid: orderUUID });
      mockOrderRepository.findOrderKeysByOrderId.mockResolvedValue(null);
      mockOrderRepository.createOrderKeys.mockResolvedValue({});
      mockNestedJsonHandlerService.flatten.mockReturnValueOnce({
        'message.hello': 'Hello, {name}!',
        'message.car': 'car | cars',
      });

      const result = await service.processFileUpload(
        orderUUID,
        makeYamlFile(yamlContent),
        undefined,
        FormatType.VUE_I18N,
      );

      expect(result.success).toBe(true);
      expect(result.isValid).toBe(true);
    });
  });

  // =========================================================================
  // checkout
  // =========================================================================
  describe('checkout', () => {
    const makeOrder = (overrides: Record<string, unknown> = {}) => ({
      id: 1,
      uuid: 'checkout-uuid',
      status: OrderStatus.CREATED,
      sourceLanguage: 'en',
      tokenCount: 1000,
      pricePerLanguage: '0.50',
      email: '',
      ...overrides,
    });

    it('should create a checkout session with correct price', async () => {
      const order = makeOrder();
      mockOrderRepository.findByUuid.mockResolvedValue(order);
      mockOrderRepository.update.mockResolvedValue(order);

      const targetLanguages = ['de', 'fr'];
      const expectedTotal = pricingService.calculateTotalPrice(
        0.5,
        targetLanguages.length,
        false,
      ).totalPrice;

      const result = await service.checkout({
        orderUUID: 'checkout-uuid',
        email: 'buyer@example.com',
        targetLanguages,
        displayPrice: expectedTotal,
        hasPriority: false,
      });

      expect(result.success).toBe(true);
      expect(result.sessionId).toBe('cs_test_123');
      expect(result.checkoutUrl).toBeDefined();
      expect(mockStripeService.createCheckoutSession).toHaveBeenCalledWith(
        expect.objectContaining({
          orderUUID: 'checkout-uuid',
          email: 'buyer@example.com',
        }),
      );
      expect(mockUsersService.createOrFindByEmail).toHaveBeenCalledWith(
        'buyer@example.com',
      );
    });

    it('should reject checkout with price mismatch', async () => {
      const order = makeOrder();
      mockOrderRepository.findByUuid.mockResolvedValue(order);

      await expect(
        service.checkout({
          orderUUID: 'checkout-uuid',
          email: 'buyer@example.com',
          targetLanguages: ['de'],
          displayPrice: 0.01,
          hasPriority: false,
        }),
      ).rejects.toThrow(BadRequestException);

      await expect(
        service.checkout({
          orderUUID: 'checkout-uuid',
          email: 'buyer@example.com',
          targetLanguages: ['de'],
          displayPrice: 0.01,
          hasPriority: false,
        }),
      ).rejects.toThrow('PRICE_MISMATCH');
    });

    it('should reject checkout when order not found', async () => {
      mockOrderRepository.findByUuid.mockResolvedValue(null);

      await expect(
        service.checkout({
          orderUUID: 'nonexistent',
          email: 'buyer@example.com',
          targetLanguages: ['de'],
          displayPrice: 10,
          hasPriority: false,
        }),
      ).rejects.toThrow('ORDER_NOT_FOUND');
    });

    it('should reject checkout when file not uploaded', async () => {
      const order = makeOrder({ sourceLanguage: null });
      mockOrderRepository.findByUuid.mockResolvedValue(order);

      await expect(
        service.checkout({
          orderUUID: 'checkout-uuid',
          email: 'buyer@example.com',
          targetLanguages: ['de'],
          displayPrice: 10,
          hasPriority: false,
        }),
      ).rejects.toThrow('FILE_NOT_UPLOADED');
    });

    it('should reject checkout with empty target languages', async () => {
      const order = makeOrder();
      mockOrderRepository.findByUuid.mockResolvedValue(order);

      await expect(
        service.checkout({
          orderUUID: 'checkout-uuid',
          email: 'buyer@example.com',
          targetLanguages: [],
          displayPrice: 10,
          hasPriority: false,
        }),
      ).rejects.toThrow('INVALID_LANGUAGES');
    });

    it('should include priority fee when hasPriority is true', async () => {
      const order = makeOrder();
      mockOrderRepository.findByUuid.mockResolvedValue(order);
      mockOrderRepository.update.mockResolvedValue(order);

      const expectedTotal = pricingService.calculateTotalPrice(
        0.5,
        2,
        true,
      ).totalPrice;

      const result = await service.checkout({
        orderUUID: 'checkout-uuid',
        email: 'buyer@example.com',
        targetLanguages: ['de', 'fr'],
        displayPrice: expectedTotal,
        hasPriority: true,
      });

      expect(result.success).toBe(true);
      expect(mockStripeService.createCheckoutSession).toHaveBeenCalledWith(
        expect.objectContaining({
          amount: expectedTotal,
        }),
      );
    });

    it('should use nextjs pricing strategy for next-intl format', async () => {
      const nextjsTotal = 23.98;
      mockNextjsPricingService.calculateTotalPrice.mockReturnValue({
        totalPrice: nextjsTotal,
      });
      mockNextjsPricingService.validatePrice.mockReturnValue({
        isValid: true,
        expectedPrice: nextjsTotal,
        difference: 0,
      });

      const order = makeOrder({
        formatType: FormatType.NEXT_INTL,
        hasICU: true,
      });
      mockOrderRepository.findByUuid.mockResolvedValue(order);
      mockOrderRepository.update.mockResolvedValue(order);

      const result = await service.checkout({
        orderUUID: 'checkout-uuid',
        email: 'buyer@example.com',
        targetLanguages: ['de', 'fr'],
        displayPrice: nextjsTotal,
        hasPriority: false,
        formatType: FormatType.NEXT_INTL,
      });

      expect(result.success).toBe(true);
      expect(mockNextjsPricingService.calculateTotalPrice).toHaveBeenCalledWith(
        0.5,
        2,
        false,
        true,
      );
      expect(mockNextjsPricingService.validatePrice).toHaveBeenCalledWith(
        nextjsTotal,
        0.5,
        2,
        false,
        true,
      );
      expect(mockStripeService.createCheckoutSession).toHaveBeenCalledWith(
        expect.objectContaining({ amount: nextjsTotal }),
      );
    });

    it('should reject nextjs checkout with price mismatch', async () => {
      mockNextjsPricingService.validatePrice.mockReturnValue({
        isValid: false,
        expectedPrice: 23.98,
        difference: 10,
      });
      mockNextjsPricingService.calculateTotalPrice.mockReturnValue({
        totalPrice: 23.98,
      });

      const order = makeOrder({ formatType: FormatType.NEXT_INTL });
      mockOrderRepository.findByUuid.mockResolvedValue(order);

      await expect(
        service.checkout({
          orderUUID: 'checkout-uuid',
          email: 'buyer@example.com',
          targetLanguages: ['de'],
          displayPrice: 0.01,
          hasPriority: false,
          formatType: FormatType.NEXT_INTL,
        }),
      ).rejects.toThrow('PRICE_MISMATCH');
    });
  });

  // =========================================================================
  // getOrderWithFileInfo
  // =========================================================================
  describe('getOrderWithFileInfo', () => {
    it('should return null when order not found', async () => {
      mockOrderRepository.findByUuid.mockResolvedValue(null);

      const result = await service.getOrderWithFileInfo('nonexistent');

      expect(result).toBeNull();
    });

    it('should return order with fileInfo null when order has no sourceLanguage', async () => {
      const order = {
        id: 1,
        uuid: 'ord-1',
        sourceLanguage: null,
        tokenCount: null,
      };
      mockOrderRepository.findByUuid.mockResolvedValue(order);

      const result = await service.getOrderWithFileInfo('ord-1');

      expect(result).toEqual({ ...order, fileInfo: null });
    });

    it('should return order with fileInfo when Supabase has source file', async () => {
      const order = {
        id: 1,
        uuid: 'ord-1',
        sourceLanguage: 'en',
        tokenCount: 100,
      };
      mockOrderRepository.findByUuid.mockResolvedValue(order);
      mockSupabaseList.mockResolvedValueOnce({
        data: [{ name: 'en.json', metadata: { size: 1024 } }],
        error: null,
      });

      const result = await service.getOrderWithFileInfo('ord-1');

      expect(result).not.toBeNull();
      expect(result!.fileInfo).toEqual({
        fileName: 'en.json',
        fileSize: 1024,
      });
    });
  });

  // =========================================================================
  // getZipStatus
  // =========================================================================
  describe('getZipStatus', () => {
    it('should throw when order not found', async () => {
      mockOrderRepository.findByUuid.mockResolvedValue(null);

      await expect(service.getZipStatus('nonexistent')).rejects.toThrow(
        BadRequestException,
      );
      await expect(service.getZipStatus('nonexistent')).rejects.toThrow(
        'ORDER_NOT_FOUND',
      );
    });

    it('should return isZipReady when order found', async () => {
      mockOrderRepository.findByUuid.mockResolvedValue({
        id: 1,
        uuid: 'ord-1',
        isZipReady: true,
      });

      const result = await service.getZipStatus('ord-1');

      expect(result).toEqual({ isZipReady: true });
    });
  });

  // =========================================================================
  // getTranslationsStatus
  // =========================================================================
  describe('getTranslationsStatus', () => {
    it('should throw when order not found', async () => {
      mockOrderRepository.findByUuid.mockResolvedValue(null);

      await expect(
        service.getTranslationsStatus('nonexistent'),
      ).rejects.toThrow('ORDER_NOT_FOUND');
    });

    it('should return pending status when no translations exist', async () => {
      mockOrderRepository.findByUuid.mockResolvedValue({
        id: 1,
        uuid: 'test',
        status: OrderStatus.IN_PROCESS,
        targetLanguages: ['de', 'fr'],
      });
      mockTranslationRepository.getLanguageStatusByOrderUUID.mockResolvedValue(
        [],
      );

      const result = await service.getTranslationsStatus('test');

      expect(result.totalLanguages).toBe(2);
      expect(result.completedLanguages).toBe(0);
      expect(result.languages).toHaveLength(2);
      expect(result.languages[0].status).toBe('pending');
    });

    it('should return completed status when all translations are done', async () => {
      mockOrderRepository.findByUuid.mockResolvedValue({
        id: 1,
        uuid: 'test',
        status: OrderStatus.IN_PROCESS,
        targetLanguages: ['de', 'fr'],
      });
      mockTranslationRepository.getLanguageStatusByOrderUUID.mockResolvedValue([
        { language: 'de', total: 10, translated: 10 },
        { language: 'fr', total: 10, translated: 10 },
      ]);

      const result = await service.getTranslationsStatus('test');

      expect(result.completedLanguages).toBe(2);
      expect(result.languages[0].status).toBe('completed');
      expect(result.languages[1].status).toBe('completed');
    });

    it('should return processing status when translations are partially done', async () => {
      mockOrderRepository.findByUuid.mockResolvedValue({
        id: 1,
        uuid: 'test',
        status: OrderStatus.IN_PROCESS,
        targetLanguages: ['de', 'fr'],
      });
      mockTranslationRepository.getLanguageStatusByOrderUUID.mockResolvedValue([
        { language: 'de', total: 10, translated: 5 },
        { language: 'fr', total: 10, translated: 10 },
      ]);

      const result = await service.getTranslationsStatus('test');

      expect(result.completedLanguages).toBe(1);
      const de = result.languages.find((l) => l.code === 'de');
      const fr = result.languages.find((l) => l.code === 'fr');
      expect(de!.status).toBe('processing');
      expect(fr!.status).toBe('completed');
    });

    it('should return pending when stats exist but translated is zero', async () => {
      mockOrderRepository.findByUuid.mockResolvedValue({
        id: 1,
        uuid: 'test',
        status: OrderStatus.IN_PROCESS,
        targetLanguages: ['de'],
      });
      mockTranslationRepository.getLanguageStatusByOrderUUID.mockResolvedValue([
        { language: 'de', total: 10, translated: 0 },
      ]);

      const result = await service.getTranslationsStatus('test');

      expect(result.completedLanguages).toBe(0);
      expect(result.languages[0].status).toBe('pending');
    });
  });

  // =========================================================================
  // getDownloadUrl
  // =========================================================================
  describe('getDownloadUrl', () => {
    it('should throw when order not found', async () => {
      mockOrderRepository.findByUuid.mockResolvedValue(null);

      await expect(service.getDownloadUrl('nonexistent')).rejects.toThrow(
        BadRequestException,
      );
      await expect(service.getDownloadUrl('nonexistent')).rejects.toThrow(
        'ORDER_NOT_FOUND',
      );
    });

    it('should throw when ZIP is not ready', async () => {
      mockOrderRepository.findByUuid.mockResolvedValue({
        id: 1,
        uuid: 'test',
        isZipReady: false,
      });

      await expect(service.getDownloadUrl('test')).rejects.toThrow(
        NotFoundException,
      );
    });

    it('should return download URL and update order when ZIP is ready', async () => {
      const order = {
        id: 10,
        uuid: 'test',
        isZipReady: true,
        downloadedAt: null,
        userId: null,
      };
      mockOrderRepository.findByUuid.mockResolvedValue(order);
      mockOrderRepository.update.mockResolvedValue({});
      mockZipService.getSignedDownloadUrl.mockResolvedValue(
        'https://storage.example/signed-url',
      );
      mockZipService.getZipFileSize.mockResolvedValue(2048);

      const result = await service.getDownloadUrl('test');

      expect(result.downloadUrl).toBe('https://storage.example/signed-url');
      expect(result.fileSize).toBe(2048);
      expect(result.fileName).toBe('localepack.zip');
      expect(result.expiresAt).toBeDefined();
      expect(mockZipService.getSignedDownloadUrl).toHaveBeenCalledWith(
        'test',
        3600,
      );
      expect(mockZipService.getZipFileSize).toHaveBeenCalledWith('test');
      expect(mockOrderRepository.update).toHaveBeenCalledWith(10, {
        downloadedAt: expect.any(Date),
      });
      expect(mockActivityLogService.log).toHaveBeenCalledWith({
        userId: null,
        action: ActivityType.ZIP_DOWNLOADED,
        metadata: { orderUUID: 'test' },
      });
    });

    it('should NOT update downloadedAt when already set', async () => {
      const order = {
        id: 10,
        uuid: 'test',
        isZipReady: true,
        downloadedAt: new Date('2025-01-01'),
        userId: 5,
      };
      mockOrderRepository.findByUuid.mockResolvedValue(order);
      mockZipService.getSignedDownloadUrl.mockResolvedValue(
        'https://storage.example/signed-url',
      );
      mockZipService.getZipFileSize.mockResolvedValue(4096);

      const result = await service.getDownloadUrl('test');

      expect(result.downloadUrl).toBe('https://storage.example/signed-url');
      expect(result.fileSize).toBe(4096);
      expect(mockOrderRepository.update).not.toHaveBeenCalled();
      expect(mockActivityLogService.log).toHaveBeenCalledWith({
        userId: 5,
        action: ActivityType.ZIP_DOWNLOADED,
        metadata: { orderUUID: 'test' },
      });
    });
  });
});
