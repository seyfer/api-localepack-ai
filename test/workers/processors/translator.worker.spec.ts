import { beforeEach, describe, it, expect, vi } from 'vitest';
import { Test, TestingModule } from '@nestjs/testing';
import { getQueueToken } from '@nestjs/bullmq';
import { ORDER_REPOSITORY } from '../../../src/orders/infrastructure/persistence/order.repository';
import { TRANSLATION_REPOSITORY } from '../../../src/translations/infrastructure/persistence/translation.repository';
import { TranslationCacheService } from '../../../src/translations/translation-cache.service';
import { OpenAIService } from '../../../src/openai/openai.service';
import { ResendService } from '../../../src/resend/resend.service';
import { ActivityLogService } from '../../../src/activity-log/activity-log.service';
import { IcuParserService } from '../../../src/workers/services/icu-parser.service';
import { TranslatorWorker } from '../../../src/workers/processors/translator.worker';
import {
  ZIP_GENERATION_QUEUE,
  DEAD_LETTER_QUEUE,
} from '../../../src/queue/queue.constants';
import { TranslationJobData } from '../../../src/workers/processors/translation-scheduler.worker';
import { ActivityType } from '../../../src/activity-log/domain/activity-log';
import { OrderStatus } from '../../../src/orders/domain/order-status.enum';
import { FormatType } from '../../../src/orders/domain/format-type.enum';

const makeJob = <T>(
  data: T,
  overrides: Partial<{
    id: string;
    attemptsMade: number;
    opts: { attempts?: number };
  }> = {},
) =>
  ({
    id: overrides.id ?? 'job-1',
    data,
    attemptsMade: overrides.attemptsMade ?? 0,
    opts: { attempts: 5, ...overrides.opts },
  }) as any;

describe('TranslatorWorker', () => {
  let worker: TranslatorWorker;
  let mockOrderRepository: {
    findById: ReturnType<typeof vi.fn>;
    update: ReturnType<typeof vi.fn>;
  };
  let mockTranslationRepository: {
    findOrderTranslationsByKeys: ReturnType<typeof vi.fn>;
    updateOrderTranslationsBulk: ReturnType<typeof vi.fn>;
    countTranslationsByOrderId: ReturnType<typeof vi.fn>;
  };
  let mockTranslationCacheService: {
    getTranslationsBulk: ReturnType<typeof vi.fn>;
    setTranslationsBulk: ReturnType<typeof vi.fn>;
    updateCacheTranslationsBulk: ReturnType<typeof vi.fn>;
  };
  let mockOpenaiService: { translateBatch: ReturnType<typeof vi.fn> };
  let mockZipperQueue: { add: ReturnType<typeof vi.fn> };
  let mockDeadLetterQueue: { add: ReturnType<typeof vi.fn> };
  let mockResendService: { sendMail: ReturnType<typeof vi.fn> };
  let mockActivityLogService: { log: ReturnType<typeof vi.fn> };
  let mockIcuParserService: {
    hasICU: ReturnType<typeof vi.fn>;
    extractTextSegments: ReturnType<typeof vi.fn>;
    reconstruct: ReturnType<typeof vi.fn>;
    validate: ReturnType<typeof vi.fn>;
    repairQuoteEscaping: ReturnType<typeof vi.fn>;
  };

  const baseJobData: TranslationJobData = {
    orderUUID: 'ord-uuid-1',
    orderId: 1,
    targetLanguage: 'de',
    chunkIndex: 0,
    totalChunks: 1,
    keys: ['key1', 'key2'],
    sourceLanguage: 'en',
    chunkContent: {
      key1: { message: 'Hello' },
      key2: { message: 'World' },
    },
    formatType: 'chrome' as any,
    hasICU: false,
    translateExtensionName: true,
  };

  beforeEach(async () => {
    vi.clearAllMocks();

    mockOrderRepository = {
      findById: vi.fn(),
      update: vi.fn(),
    };
    mockTranslationRepository = {
      findOrderTranslationsByKeys: vi.fn().mockResolvedValue([
        { id: 1, messageKey: 'key1', isTranslated: false },
        { id: 2, messageKey: 'key2', isTranslated: false },
      ]),
      updateOrderTranslationsBulk: vi.fn().mockResolvedValue(undefined),
      countTranslationsByOrderId: vi
        .fn()
        .mockResolvedValue({ total: 2, translated: 2 }),
    };
    mockTranslationCacheService = {
      getTranslationsBulk: vi.fn().mockResolvedValue({
        hits: new Map(),
        misses: ['key1', 'key2'],
        cacheEntries: new Map(),
      }),
      setTranslationsBulk: vi.fn().mockResolvedValue(
        new Map([
          ['key1', 1],
          ['key2', 2],
        ]),
      ),
      updateCacheTranslationsBulk: vi.fn().mockResolvedValue(undefined),
    };
    mockOpenaiService = {
      translateBatch: vi.fn().mockResolvedValue({
        key1: { message: 'Hallo' },
        key2: { message: 'Welt' },
      }),
    };
    mockZipperQueue = { add: vi.fn().mockResolvedValue(undefined) };
    mockDeadLetterQueue = { add: vi.fn().mockResolvedValue(undefined) };
    mockResendService = { sendMail: vi.fn().mockResolvedValue(undefined) };
    mockActivityLogService = { log: vi.fn().mockResolvedValue({ id: 1 }) };
    mockIcuParserService = {
      hasICU: vi.fn().mockReturnValue(false),
      extractTextSegments: vi.fn().mockReturnValue([]),
      reconstruct: vi.fn().mockImplementation(() => ''),
      validate: vi.fn().mockReturnValue({ valid: true }),
      repairQuoteEscaping: vi.fn().mockReturnValue({ repaired: '', fixes: [] }),
    };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        TranslatorWorker,
        { provide: ORDER_REPOSITORY, useValue: mockOrderRepository },
        {
          provide: TRANSLATION_REPOSITORY,
          useValue: mockTranslationRepository,
        },
        {
          provide: TranslationCacheService,
          useValue: mockTranslationCacheService,
        },
        { provide: OpenAIService, useValue: mockOpenaiService },
        {
          provide: getQueueToken(ZIP_GENERATION_QUEUE),
          useValue: mockZipperQueue,
        },
        {
          provide: getQueueToken(DEAD_LETTER_QUEUE),
          useValue: mockDeadLetterQueue,
        },
        { provide: ResendService, useValue: mockResendService },
        { provide: ActivityLogService, useValue: mockActivityLogService },
        { provide: IcuParserService, useValue: mockIcuParserService },
      ],
    }).compile();

    module.useLogger(false);
    worker = module.get<TranslatorWorker>(TranslatorWorker);
  });

  describe('should be defined', () => {
    it('should be defined', () => {
      expect(worker).toBeDefined();
    });
  });

  describe('process - terminal state guards', () => {
    it('should skip processing when order is CANCELED', async () => {
      mockOrderRepository.findById.mockResolvedValue({
        id: 1,
        status: OrderStatus.CANCELED,
      });

      const job = makeJob(baseJobData);
      const result = await worker.process(job);

      expect(result).toEqual({
        translatedCount: 0,
        cachedCount: 0,
        newCount: 0,
        allChunksComplete: false,
        allLanguagesComplete: false,
      });
      expect(mockOpenaiService.translateBatch).not.toHaveBeenCalled();
    });

    it('should skip processing when order is REFUNDED', async () => {
      mockOrderRepository.findById.mockResolvedValue({
        id: 1,
        status: OrderStatus.REFUNDED,
      });

      const job = makeJob(baseJobData);
      const result = await worker.process(job);

      expect(result).toEqual({
        translatedCount: 0,
        cachedCount: 0,
        newCount: 0,
        allChunksComplete: false,
        allLanguagesComplete: false,
      });
      expect(mockOpenaiService.translateBatch).not.toHaveBeenCalled();
    });
  });

  describe('process - cache hit flow', () => {
    it('should return cached translations without calling OpenAI', async () => {
      mockTranslationCacheService.getTranslationsBulk.mockResolvedValue({
        hits: new Map([
          ['key1', 'Hallo'],
          ['key2', 'Welt'],
        ]),
        misses: [],
        cacheEntries: new Map([
          ['key1', 1],
          ['key2', 2],
        ]),
      });
      mockTranslationRepository.countTranslationsByOrderId.mockResolvedValue({
        total: 2,
        translated: 1,
      });

      const job = makeJob(baseJobData);
      const result = await worker.process(job);

      expect(mockOpenaiService.translateBatch).not.toHaveBeenCalled();
      expect(result.translatedCount).toBe(2);
      expect(result.cachedCount).toBe(2);
      expect(result.newCount).toBe(0);
    });

    it('should report correct cachedCount and newCount=0', async () => {
      mockTranslationCacheService.getTranslationsBulk.mockResolvedValue({
        hits: new Map([
          ['key1', 'Hallo'],
          ['key2', 'Welt'],
        ]),
        misses: [],
        cacheEntries: new Map([
          ['key1', 1],
          ['key2', 2],
        ]),
      });
      mockTranslationRepository.countTranslationsByOrderId.mockResolvedValue({
        total: 2,
        translated: 2,
      });

      const job = makeJob(baseJobData);
      const result = await worker.process(job);

      expect(result.cachedCount).toBe(2);
      expect(result.newCount).toBe(0);
    });
  });

  describe('process - cache miss flow', () => {
    it('should call OpenAI translateBatch for uncached keys', async () => {
      mockTranslationCacheService.getTranslationsBulk.mockResolvedValue({
        hits: new Map(),
        misses: ['key1', 'key2'],
        cacheEntries: new Map(),
      });

      const job = makeJob(baseJobData);
      await worker.process(job);

      expect(mockOpenaiService.translateBatch).toHaveBeenCalledWith({
        content: baseJobData.chunkContent,
        sourceLanguage: 'en',
        targetLanguage: 'de',
        formatType: 'chrome',
        strictNonEnglish: false,
        extensionName: null,
        translateExtensionName: true,
      });
    });

    it('should store new translations in cache via setTranslationsBulk', async () => {
      mockTranslationCacheService.getTranslationsBulk.mockResolvedValue({
        hits: new Map(),
        misses: ['key1', 'key2'],
        cacheEntries: new Map(),
      });
      mockOpenaiService.translateBatch.mockResolvedValue({
        key1: { message: 'Hallo' },
        key2: { message: 'Welt' },
      });

      const job = makeJob(baseJobData);
      await worker.process(job);

      expect(
        mockTranslationCacheService.setTranslationsBulk,
      ).toHaveBeenCalled();
      const [translationsMap, lang] =
        mockTranslationCacheService.setTranslationsBulk.mock.calls[0];
      expect(lang).toBe('de');
      expect(translationsMap.get('key1')).toEqual({
        sourceText: 'Hello',
        translation: 'Hallo',
      });
      expect(translationsMap.get('key2')).toEqual({
        sourceText: 'World',
        translation: 'Welt',
      });
    });

    it('should merge new cache IDs into cacheEntries map', async () => {
      const newIds = new Map([
        ['key1', 10],
        ['key2', 11],
      ]);
      mockTranslationCacheService.getTranslationsBulk.mockResolvedValue({
        hits: new Map(),
        misses: ['key1', 'key2'],
        cacheEntries: new Map(),
      });
      mockTranslationCacheService.setTranslationsBulk.mockResolvedValue(newIds);

      const job = makeJob(baseJobData);
      await worker.process(job);

      expect(
        mockTranslationRepository.updateOrderTranslationsBulk,
      ).toHaveBeenCalledWith(
        expect.arrayContaining([
          expect.objectContaining({
            id: 1,
            isTranslated: true,
            translationCacheId: 10,
          }),
          expect.objectContaining({
            id: 2,
            isTranslated: true,
            translationCacheId: 11,
          }),
        ]),
      );
    });
  });

  describe('process - mixed cache hit/miss', () => {
    it('should only translate cache misses via OpenAI', async () => {
      mockTranslationCacheService.getTranslationsBulk.mockResolvedValue({
        hits: new Map([['key1', 'Hallo']]),
        misses: ['key2'],
        cacheEntries: new Map([['key1', 1]]),
      });
      mockOpenaiService.translateBatch.mockResolvedValue({
        key2: { message: 'Welt' },
      });

      const job = makeJob(baseJobData);
      await worker.process(job);

      expect(mockOpenaiService.translateBatch).toHaveBeenCalledWith({
        content: { key2: { message: 'World' } },
        sourceLanguage: 'en',
        targetLanguage: 'de',
        formatType: 'chrome',
        strictNonEnglish: false,
        extensionName: null,
        translateExtensionName: true,
      });
    });

    it('should update OrderTranslation records with bulk update', async () => {
      mockTranslationCacheService.getTranslationsBulk.mockResolvedValue({
        hits: new Map(),
        misses: ['key1', 'key2'],
        cacheEntries: new Map(),
      });
      mockTranslationCacheService.setTranslationsBulk.mockResolvedValue(
        new Map([
          ['key1', 1],
          ['key2', 2],
        ]),
      );

      const job = makeJob(baseJobData);
      await worker.process(job);

      expect(
        mockTranslationRepository.updateOrderTranslationsBulk,
      ).toHaveBeenCalled();
    });

    it('should skip already-translated OrderTranslation records', async () => {
      mockTranslationRepository.findOrderTranslationsByKeys.mockResolvedValue([
        { id: 1, messageKey: 'key1', isTranslated: true },
        { id: 2, messageKey: 'key2', isTranslated: false },
      ]);
      mockTranslationCacheService.getTranslationsBulk.mockResolvedValue({
        hits: new Map(),
        misses: ['key1', 'key2'],
        cacheEntries: new Map(),
      });
      mockTranslationCacheService.setTranslationsBulk.mockResolvedValue(
        new Map([
          ['key1', 1],
          ['key2', 2],
        ]),
      );

      const job = makeJob(baseJobData);
      await worker.process(job);

      const bulkUpdates =
        mockTranslationRepository.updateOrderTranslationsBulk.mock.calls[0][0];
      expect(bulkUpdates).toHaveLength(1);
      expect(bulkUpdates[0].id).toBe(2);
    });

    it('should not mark records translated when cache linkage is missing', async () => {
      mockTranslationCacheService.getTranslationsBulk.mockResolvedValue({
        hits: new Map(),
        misses: ['key1', 'key2'],
        cacheEntries: new Map(),
      });
      mockTranslationCacheService.setTranslationsBulk.mockResolvedValue(
        new Map([['key1', 101]]),
      );
      mockTranslationRepository.countTranslationsByOrderId.mockResolvedValue({
        total: 2,
        translated: 1,
      });

      const job = makeJob(baseJobData);
      const result = await worker.process(job);

      expect(
        mockTranslationRepository.updateOrderTranslationsBulk,
      ).toHaveBeenCalledWith([
        expect.objectContaining({
          id: 1,
          isTranslated: true,
          translationCacheId: 101,
        }),
      ]);
      expect(result.translatedCount).toBe(1);
      expect(result.allLanguagesComplete).toBe(false);
    });

    it('should retry unchanged fresh translations with strict mode and overwrite cache value', async () => {
      const unchangedJobData: TranslationJobData = {
        ...baseJobData,
        sourceLanguage: 'en',
        targetLanguage: 'uk',
        keys: ['key1'],
        chunkContent: {
          key1: { message: 'Compare two texts' },
        },
      };

      mockTranslationRepository.findOrderTranslationsByKeys.mockResolvedValue([
        { id: 1, messageKey: 'key1', isTranslated: false },
      ]);
      mockTranslationCacheService.getTranslationsBulk.mockResolvedValue({
        hits: new Map(),
        misses: ['key1'],
        cacheEntries: new Map(),
        canonicalSourceTexts: new Map([['key1', 'Compare two texts']]),
      });
      mockOpenaiService.translateBatch
        .mockResolvedValueOnce({
          key1: { message: 'Compare two texts' },
        })
        .mockResolvedValueOnce({
          key1: { message: 'Порівняйте два тексти' },
        });
      mockTranslationCacheService.setTranslationsBulk
        .mockResolvedValueOnce(new Map([['key1', 140]]))
        .mockResolvedValueOnce(new Map());

      const job = makeJob(unchangedJobData);
      await worker.process(job);

      expect(mockOpenaiService.translateBatch).toHaveBeenCalledTimes(2);
      expect(mockOpenaiService.translateBatch).toHaveBeenNthCalledWith(2, {
        content: { key1: { message: 'Compare two texts' } },
        sourceLanguage: 'en',
        targetLanguage: 'uk',
        formatType: 'chrome',
        strictNonEnglish: true,
        extensionName: null,
        translateExtensionName: true,
      });
      expect(
        mockTranslationCacheService.setTranslationsBulk,
      ).toHaveBeenLastCalledWith(
        new Map([
          [
            'key1',
            {
              sourceText: 'Compare two texts',
              translation: 'Порівняйте два тексти',
            },
          ],
        ]),
        'uk',
        new Map([['key1', 140]]),
        'en',
        new Map([['key1', 'Compare two texts']]),
      );
    });

    it('should not retry unchanged cache hits (prevents unnecessary OpenAI calls)', async () => {
      const unchangedJobData: TranslationJobData = {
        ...baseJobData,
        sourceLanguage: 'en',
        targetLanguage: 'uk',
        keys: ['key1'],
        chunkContent: {
          key1: { message: 'Compare two texts' },
        },
      };

      mockTranslationRepository.findOrderTranslationsByKeys.mockResolvedValue([
        { id: 1, messageKey: 'key1', isTranslated: false },
      ]);
      mockTranslationCacheService.getTranslationsBulk.mockResolvedValue({
        hits: new Map([['key1', 'Compare two texts']]),
        misses: [],
        cacheEntries: new Map([['key1', 140]]),
        canonicalSourceTexts: new Map([['key1', 'Compare two texts']]),
      });
      mockOpenaiService.translateBatch.mockResolvedValue({
        key1: { message: 'Порівняйте два тексти' },
      });
      mockTranslationCacheService.setTranslationsBulk.mockResolvedValue(
        new Map(),
      );
      mockTranslationRepository.countTranslationsByOrderId.mockResolvedValue({
        total: 1,
        translated: 1,
      });

      await worker.process(makeJob(unchangedJobData));
      expect(mockOpenaiService.translateBatch).not.toHaveBeenCalled();
    });

    it('should not retry unchanged cache hits even when cacheId changes', async () => {
      const jobDataA: TranslationJobData = {
        ...baseJobData,
        sourceLanguage: 'en',
        targetLanguage: 'uk',
        keys: ['keyA'],
        chunkContent: { keyA: { message: 'Test string' } },
      };

      // First job: cacheId 100
      mockTranslationRepository.findOrderTranslationsByKeys.mockResolvedValue([
        { id: 1, messageKey: 'keyA', isTranslated: false },
      ]);
      mockTranslationCacheService.getTranslationsBulk.mockResolvedValue({
        hits: new Map([['keyA', 'Test string']]),
        misses: [],
        cacheEntries: new Map([['keyA', 100]]),
        canonicalSourceTexts: new Map([['keyA', 'Test string']]),
      });
      mockOpenaiService.translateBatch.mockResolvedValue({
        keyA: { message: 'Тестовий рядок' },
      });
      mockTranslationCacheService.setTranslationsBulk.mockResolvedValue(
        new Map(),
      );
      mockTranslationRepository.countTranslationsByOrderId.mockResolvedValue({
        total: 1,
        translated: 1,
      });

      await worker.process(makeJob(jobDataA));
      expect(mockOpenaiService.translateBatch).not.toHaveBeenCalled();

      mockOpenaiService.translateBatch.mockClear();
      mockTranslationCacheService.getTranslationsBulk.mockResolvedValue({
        hits: new Map([['keyA', 'Test string']]),
        misses: [],
        cacheEntries: new Map([['keyA', 200]]),
        canonicalSourceTexts: new Map([['keyA', 'Test string']]),
      });
      mockOpenaiService.translateBatch.mockResolvedValue({
        keyA: { message: 'Тестовий рядок' },
      });

      await worker.process(makeJob(jobDataA));
      expect(mockOpenaiService.translateBatch).not.toHaveBeenCalled();
    });

    it('should not retry unchanged technical cache hits', async () => {
      const technicalJobData: TranslationJobData = {
        ...baseJobData,
        sourceLanguage: 'en',
        targetLanguage: 'uk',
        keys: ['key1'],
        chunkContent: {
          key1: { message: 'JSON' },
        },
      };

      mockTranslationRepository.findOrderTranslationsByKeys.mockResolvedValue([
        { id: 1, messageKey: 'key1', isTranslated: false },
      ]);
      mockTranslationCacheService.getTranslationsBulk.mockResolvedValue({
        hits: new Map([['key1', 'JSON']]),
        misses: [],
        cacheEntries: new Map([['key1', 501]]),
        canonicalSourceTexts: new Map([['key1', 'JSON']]),
      });
      mockTranslationRepository.countTranslationsByOrderId.mockResolvedValue({
        total: 1,
        translated: 1,
      });

      const job = makeJob(technicalJobData);
      await worker.process(job);

      expect(mockOpenaiService.translateBatch).not.toHaveBeenCalled();
      expect(
        mockTranslationCacheService.setTranslationsBulk,
      ).not.toHaveBeenCalled();
    });

    it('should not retry unchanged URLs', async () => {
      const urlJobData: TranslationJobData = {
        ...baseJobData,
        sourceLanguage: 'en',
        targetLanguage: 'de',
        keys: ['key1'],
        chunkContent: {
          key1: { message: 'https://example.com/path' },
        },
      };

      mockTranslationRepository.findOrderTranslationsByKeys.mockResolvedValue([
        { id: 1, messageKey: 'key1', isTranslated: false },
      ]);
      mockTranslationCacheService.getTranslationsBulk.mockResolvedValue({
        hits: new Map([['key1', 'https://example.com/path']]),
        misses: [],
        cacheEntries: new Map([['key1', 601]]),
        canonicalSourceTexts: new Map([['key1', 'https://example.com/path']]),
      });
      mockTranslationRepository.countTranslationsByOrderId.mockResolvedValue({
        total: 1,
        translated: 1,
      });

      const job = makeJob(urlJobData);
      await worker.process(job);

      expect(mockOpenaiService.translateBatch).not.toHaveBeenCalled();
    });

    it('should not retry unchanged emails', async () => {
      const emailJobData: TranslationJobData = {
        ...baseJobData,
        sourceLanguage: 'en',
        targetLanguage: 'fr',
        keys: ['key1'],
        chunkContent: {
          key1: { message: 'user@example.com' },
        },
      };

      mockTranslationRepository.findOrderTranslationsByKeys.mockResolvedValue([
        { id: 1, messageKey: 'key1', isTranslated: false },
      ]);
      mockTranslationCacheService.getTranslationsBulk.mockResolvedValue({
        hits: new Map([['key1', 'user@example.com']]),
        misses: [],
        cacheEntries: new Map([['key1', 602]]),
        canonicalSourceTexts: new Map([['key1', 'user@example.com']]),
      });
      mockTranslationRepository.countTranslationsByOrderId.mockResolvedValue({
        total: 1,
        translated: 1,
      });

      const job = makeJob(emailJobData);
      await worker.process(job);

      expect(mockOpenaiService.translateBatch).not.toHaveBeenCalled();
    });

    it('should not retry unchanged camelCase identifiers', async () => {
      const camelJobData: TranslationJobData = {
        ...baseJobData,
        sourceLanguage: 'en',
        targetLanguage: 'de',
        keys: ['key1'],
        chunkContent: {
          key1: { message: 'pageNotFound' },
        },
      };

      mockTranslationRepository.findOrderTranslationsByKeys.mockResolvedValue([
        { id: 1, messageKey: 'key1', isTranslated: false },
      ]);
      mockTranslationCacheService.getTranslationsBulk.mockResolvedValue({
        hits: new Map([['key1', 'pageNotFound']]),
        misses: [],
        cacheEntries: new Map([['key1', 603]]),
        canonicalSourceTexts: new Map([['key1', 'pageNotFound']]),
      });
      mockTranslationRepository.countTranslationsByOrderId.mockResolvedValue({
        total: 1,
        translated: 1,
      });

      const job = makeJob(camelJobData);
      await worker.process(job);

      expect(mockOpenaiService.translateBatch).not.toHaveBeenCalled();
    });

    it('should not retry unchanged placeholder-only text', async () => {
      const placeholderJobData: TranslationJobData = {
        ...baseJobData,
        sourceLanguage: 'en',
        targetLanguage: 'de',
        keys: ['key1', 'key2'],
        chunkContent: {
          key1: { message: '{count} items' },
          key2: { message: '$USER$' },
        },
      };

      mockTranslationRepository.findOrderTranslationsByKeys.mockResolvedValue([
        { id: 1, messageKey: 'key1', isTranslated: false },
        { id: 2, messageKey: 'key2', isTranslated: false },
      ]);
      mockTranslationCacheService.getTranslationsBulk.mockResolvedValue({
        hits: new Map([
          ['key1', '{count} items'],
          ['key2', '$USER$'],
        ]),
        misses: [],
        cacheEntries: new Map([
          ['key1', 604],
          ['key2', 605],
        ]),
        canonicalSourceTexts: new Map([
          ['key1', '{count} items'],
          ['key2', '$USER$'],
        ]),
      });
      mockTranslationRepository.countTranslationsByOrderId.mockResolvedValue({
        total: 2,
        translated: 2,
      });

      const job = makeJob(placeholderJobData);
      await worker.process(job);

      expect(mockOpenaiService.translateBatch).not.toHaveBeenCalled();
    });

    it('should not retry empty/whitespace-only text', async () => {
      const emptyJobData: TranslationJobData = {
        ...baseJobData,
        sourceLanguage: 'en',
        targetLanguage: 'de',
        keys: ['key1'],
        chunkContent: {
          key1: { message: '   ' },
        },
      };

      mockTranslationRepository.findOrderTranslationsByKeys.mockResolvedValue([
        { id: 1, messageKey: 'key1', isTranslated: false },
      ]);
      mockTranslationCacheService.getTranslationsBulk.mockResolvedValue({
        hits: new Map([['key1', '   ']]),
        misses: [],
        cacheEntries: new Map([['key1', 606]]),
        canonicalSourceTexts: new Map([['key1', '   ']]),
      });
      mockTranslationRepository.countTranslationsByOrderId.mockResolvedValue({
        total: 1,
        translated: 1,
      });

      const job = makeJob(emptyJobData);
      await worker.process(job);

      expect(mockOpenaiService.translateBatch).not.toHaveBeenCalled();
    });

    it('should split timed-out batch into smaller sub-batches and succeed', async () => {
      const splitJobData: TranslationJobData = {
        ...baseJobData,
        keys: ['key1', 'key2', 'key3'],
        chunkContent: {
          key1: { message: 'Hello' },
          key2: { message: 'World' },
          key3: { message: 'Again' },
        },
      };

      mockTranslationRepository.findOrderTranslationsByKeys.mockResolvedValue([
        { id: 1, messageKey: 'key1', isTranslated: false },
        { id: 2, messageKey: 'key2', isTranslated: false },
        { id: 3, messageKey: 'key3', isTranslated: false },
      ]);
      mockTranslationCacheService.getTranslationsBulk.mockResolvedValue({
        hits: new Map(),
        misses: ['key1', 'key2', 'key3'],
        cacheEntries: new Map(),
        canonicalSourceTexts: new Map([
          ['key1', 'Hello'],
          ['key2', 'World'],
          ['key3', 'Again'],
        ]),
      });
      mockTranslationCacheService.setTranslationsBulk.mockResolvedValue(
        new Map([
          ['key1', 11],
          ['key2', 12],
          ['key3', 13],
        ]),
      );
      mockTranslationRepository.countTranslationsByOrderId.mockResolvedValue({
        total: 3,
        translated: 3,
      });

      mockOpenaiService.translateBatch
        .mockRejectedValueOnce(
          new Error('APIConnectionTimeoutError: Request timed out.'),
        )
        .mockResolvedValueOnce({
          key1: { message: 'Hallo' },
          key2: { message: 'Welt' },
        })
        .mockResolvedValueOnce({
          key3: { message: 'Noch einmal' },
        });

      const result = await worker.process(makeJob(splitJobData));

      expect(result.newCount).toBe(3);
      expect(mockOpenaiService.translateBatch).toHaveBeenCalledTimes(3);
      expect(mockOpenaiService.translateBatch).toHaveBeenNthCalledWith(
        1,
        expect.objectContaining({
          content: splitJobData.chunkContent,
          strictNonEnglish: false,
        }),
      );
      expect(mockOpenaiService.translateBatch).toHaveBeenNthCalledWith(
        2,
        expect.objectContaining({
          content: {
            key1: { message: 'Hello' },
            key2: { message: 'World' },
          },
          strictNonEnglish: false,
        }),
      );
      expect(mockOpenaiService.translateBatch).toHaveBeenNthCalledWith(
        3,
        expect.objectContaining({
          content: {
            key3: { message: 'Again' },
          },
          strictNonEnglish: false,
        }),
      );
    });
  });

  describe('process - Map-based OrderTranslation lookup', () => {
    it('should correctly match keys to OrderTranslation records via Map', async () => {
      const manyKeys = Array.from({ length: 100 }, (_, i) => `key${i}`);
      const chunkContent: Record<string, { message: string }> = {};
      for (const key of manyKeys) {
        chunkContent[key] = { message: `msg-${key}` };
      }

      const manyKeyJobData: TranslationJobData = {
        ...baseJobData,
        keys: manyKeys,
        chunkContent,
      };

      const otRecords = manyKeys.map((key, i) => ({
        id: i + 1,
        messageKey: key,
        isTranslated: false,
      }));
      mockTranslationRepository.findOrderTranslationsByKeys.mockResolvedValue(
        otRecords,
      );

      const cacheEntryMap = new Map(manyKeys.map((k, i) => [k, i + 500]));
      mockTranslationCacheService.getTranslationsBulk.mockResolvedValue({
        hits: new Map(manyKeys.map((k) => [k, `translated-${k}`])),
        misses: [],
        cacheEntries: cacheEntryMap,
      });
      mockTranslationRepository.countTranslationsByOrderId.mockResolvedValue({
        total: 100,
        translated: 99,
      });

      const job = makeJob(manyKeyJobData);
      await worker.process(job);

      const bulkUpdates =
        mockTranslationRepository.updateOrderTranslationsBulk.mock.calls[0][0];
      expect(bulkUpdates).toHaveLength(100);
      expect(bulkUpdates[0]).toMatchObject({
        id: 1,
        isTranslated: true,
        translationCacheId: 500,
      });
      expect(bulkUpdates[99]).toMatchObject({
        id: 100,
        isTranslated: true,
        translationCacheId: 599,
      });
    });
  });

  describe('process - ZIP trigger', () => {
    it('should queue ZIP generation when all translations complete', async () => {
      mockTranslationRepository.countTranslationsByOrderId.mockResolvedValue({
        total: 2,
        translated: 2,
      });

      const job = makeJob(baseJobData);
      await worker.process(job);

      expect(mockZipperQueue.add).toHaveBeenCalledWith(
        `zip-${baseJobData.orderUUID}`,
        { orderUUID: baseJobData.orderUUID, orderId: baseJobData.orderId },
        expect.objectContaining({
          jobId: `zip-${baseJobData.orderUUID}`,
          attempts: 5,
          backoff: { type: 'exponential', delay: 5000 },
        }),
      );
    });

    it('should NOT queue ZIP when translations are still pending', async () => {
      mockTranslationRepository.countTranslationsByOrderId.mockResolvedValue({
        total: 2,
        translated: 1,
      });

      const job = makeJob(baseJobData);
      await worker.process(job);

      expect(mockZipperQueue.add).not.toHaveBeenCalled();
    });

    it('should log TRANSLATION_COMPLETED activity when triggering ZIP', async () => {
      mockTranslationRepository.countTranslationsByOrderId.mockResolvedValue({
        total: 2,
        translated: 2,
      });

      const job = makeJob(baseJobData);
      await worker.process(job);

      expect(mockActivityLogService.log).toHaveBeenCalledWith({
        action: ActivityType.TRANSLATION_COMPLETED,
        metadata: { orderUUID: baseJobData.orderUUID, totalTranslated: 2 },
      });
    });

    it('should pass correct retry config to ZIP job (attempts: 5, exponential backoff)', async () => {
      mockTranslationRepository.countTranslationsByOrderId.mockResolvedValue({
        total: 2,
        translated: 2,
      });

      const job = makeJob(baseJobData);
      await worker.process(job);

      const addCall = mockZipperQueue.add.mock.calls[0];
      expect(addCall[2]).toMatchObject({
        attempts: 5,
        backoff: { type: 'exponential', delay: 5000 },
      });
    });
  });

  describe('process - result shape', () => {
    it('should return translatedCount matching keys.length', async () => {
      const job = makeJob(baseJobData);
      const result = await worker.process(job);
      expect(result.translatedCount).toBe(baseJobData.keys.length);
    });

    it('should set allChunksComplete when chunkIndex is last', async () => {
      const jobNotLast = makeJob({
        ...baseJobData,
        chunkIndex: 1,
        totalChunks: 3,
      });
      const resultNotLast = await worker.process(jobNotLast);
      expect(resultNotLast.allChunksComplete).toBe(false);

      mockTranslationRepository.countTranslationsByOrderId.mockResolvedValue({
        total: 6,
        translated: 6,
      });
      const jobLast = makeJob({
        ...baseJobData,
        chunkIndex: 2,
        totalChunks: 3,
      });
      const resultLast = await worker.process(jobLast);
      expect(resultLast.allChunksComplete).toBe(true);
    });

    it('should set allLanguagesComplete when total === translated', async () => {
      mockTranslationRepository.countTranslationsByOrderId.mockResolvedValue({
        total: 2,
        translated: 2,
      });

      const job = makeJob(baseJobData);
      const result = await worker.process(job);
      expect(result.allLanguagesComplete).toBe(true);
    });
  });

  describe('handleJobFailure - BullMQ resilience', () => {
    it('should NOT mark order as FAILED on non-final attempt', async () => {
      mockOpenaiService.translateBatch.mockRejectedValue(
        new Error('OpenAI error'),
      );
      const nonFinalJob = makeJob(baseJobData, {
        attemptsMade: 0,
        opts: { attempts: 5 },
      });

      await expect(worker.process(nonFinalJob)).rejects.toThrow('OpenAI error');
      expect(mockOrderRepository.update).not.toHaveBeenCalled();
    });

    it('should mark order as FAILED on final attempt', async () => {
      mockOpenaiService.translateBatch.mockRejectedValue(
        new Error('OpenAI error'),
      );
      mockOrderRepository.findById.mockResolvedValue({
        id: 1,
        email: 'u@test.com',
        status: OrderStatus.IN_PROCESS,
      });
      const finalJob = makeJob(baseJobData, {
        attemptsMade: 4,
        opts: { attempts: 5 },
      });

      await expect(worker.process(finalJob)).rejects.toThrow('OpenAI error');
      expect(mockOrderRepository.update).toHaveBeenCalledWith(
        baseJobData.orderId,
        {
          status: OrderStatus.FAILED,
          errorMessage: 'OpenAI error',
        },
      );
    });

    it('should send failure email on final attempt when order has email', async () => {
      mockOpenaiService.translateBatch.mockRejectedValue(
        new Error('OpenAI error'),
      );
      mockOrderRepository.findById.mockResolvedValue({
        id: 1,
        email: 'user@test.com',
        status: OrderStatus.IN_PROCESS,
      });
      const finalJob = makeJob(baseJobData, {
        attemptsMade: 4,
        opts: { attempts: 5 },
      });

      await expect(worker.process(finalJob)).rejects.toThrow();
      expect(mockResendService.sendMail).toHaveBeenCalledWith(
        expect.objectContaining({
          to: 'user@test.com',
          subject: 'Your LocalePack translation failed',
        }),
      );
    });

    it('should skip failure email when order.status is already FAILED', async () => {
      mockOpenaiService.translateBatch.mockRejectedValue(
        new Error('OpenAI error'),
      );
      mockOrderRepository.findById.mockResolvedValue({
        id: 1,
        email: 'user@test.com',
        status: OrderStatus.FAILED,
      });
      const finalJob = makeJob(baseJobData, {
        attemptsMade: 4,
        opts: { attempts: 5 },
      });

      await expect(worker.process(finalJob)).rejects.toThrow();
      expect(mockResendService.sendMail).not.toHaveBeenCalled();
    });

    it('should add to DLQ on final attempt', async () => {
      mockOpenaiService.translateBatch.mockRejectedValue(
        new Error('OpenAI error'),
      );
      mockOrderRepository.findById.mockResolvedValue({
        id: 1,
        email: null,
        status: OrderStatus.IN_PROCESS,
      });
      const finalJob = makeJob(baseJobData, {
        attemptsMade: 4,
        opts: { attempts: 5 },
      });

      await expect(worker.process(finalJob)).rejects.toThrow();
      expect(mockDeadLetterQueue.add).toHaveBeenCalledWith(
        expect.stringMatching(/^dlq-ord-uuid-1-\d+$/),
        expect.objectContaining({
          orderId: baseJobData.orderId,
          orderUUID: baseJobData.orderUUID,
          data: baseJobData,
          errorMessage: 'OpenAI error',
        }),
      );
    });

    it('should gracefully handle order lookup failure', async () => {
      mockOpenaiService.translateBatch.mockRejectedValue(
        new Error('OpenAI error'),
      );
      mockOrderRepository.findById.mockRejectedValue(new Error('DB error'));
      const finalJob = makeJob(baseJobData, {
        attemptsMade: 4,
        opts: { attempts: 5 },
      });

      // Guard calls findById first; when it rejects, the error propagates
      await expect(worker.process(finalJob)).rejects.toThrow('DB error');
    });

    it('should log TRANSLATION_FAILED activity on error', async () => {
      mockOpenaiService.translateBatch.mockRejectedValue(
        new Error('OpenAI error'),
      );
      mockOrderRepository.findById.mockResolvedValue({
        id: 1,
        email: null,
        status: OrderStatus.IN_PROCESS,
      });
      const finalJob = makeJob(baseJobData, {
        attemptsMade: 4,
        opts: { attempts: 5 },
      });

      await expect(worker.process(finalJob)).rejects.toThrow();
      expect(mockActivityLogService.log).toHaveBeenCalledWith({
        action: ActivityType.TRANSLATION_FAILED,
        metadata: expect.objectContaining({
          orderUUID: baseJobData.orderUUID,
          chunkIndex: baseJobData.chunkIndex,
          targetLanguage: baseJobData.targetLanguage,
          error: 'OpenAI error',
        }),
      });
    });
  });

  describe('process - cached ICU quote escaping repair', () => {
    const icuJobData: TranslationJobData = {
      ...baseJobData,
      formatType: FormatType.NEXT_INTL,
      chunkContent: {
        key1: {
          message: "Pipe plurals and '{name}' placeholders stay intact.",
        },
        key2: { message: 'Simple text without ICU' },
      },
    };

    it('should repair broken ICU escaping in cache hits for NEXT_INTL format', async () => {
      const brokenCachedTranslation = `Pipe-Plurale und \u201E{name}\u201C-Platzhalter blieben dabei intakt.`;
      const repairedTranslation = `Pipe-Plurale und '{name}'-Platzhalter blieben dabei intakt.`;

      mockTranslationCacheService.getTranslationsBulk.mockResolvedValue({
        hits: new Map([
          ['key1', brokenCachedTranslation],
          ['key2', 'Einfacher Text ohne ICU'],
        ]),
        misses: [],
        cacheEntries: new Map([
          ['key1', 100],
          ['key2', 101],
        ]),
      });
      mockIcuParserService.repairQuoteEscaping
        .mockReturnValueOnce({
          repaired: repairedTranslation,
          fixes: ["re-escaped '{name}'"],
        })
        .mockReturnValueOnce({
          repaired: 'Einfacher Text ohne ICU',
          fixes: [],
        });
      mockTranslationRepository.countTranslationsByOrderId.mockResolvedValue({
        total: 2,
        translated: 2,
      });

      const job = makeJob(icuJobData);
      await worker.process(job);

      expect(mockIcuParserService.repairQuoteEscaping).toHaveBeenCalledTimes(2);
      expect(
        mockTranslationCacheService.updateCacheTranslationsBulk,
      ).toHaveBeenCalledWith([
        { id: 100, language: 'de', translation: repairedTranslation },
      ]);
    });

    it('should repair broken ICU escaping in cache hits for SIMPLE_JSON format', async () => {
      const simpleJsonJobData: TranslationJobData = {
        ...icuJobData,
        formatType: FormatType.SIMPLE_JSON,
      };
      const brokenCached = `\u201E{name}\u201C bleibt erhalten.`;
      const repairedCached = `'{name}' bleibt erhalten.`;

      mockTranslationCacheService.getTranslationsBulk.mockResolvedValue({
        hits: new Map([
          ['key1', brokenCached],
          ['key2', 'Einfacher Text'],
        ]),
        misses: [],
        cacheEntries: new Map([
          ['key1', 200],
          ['key2', 201],
        ]),
      });
      mockIcuParserService.repairQuoteEscaping
        .mockReturnValueOnce({
          repaired: repairedCached,
          fixes: ["re-escaped '{name}'"],
        })
        .mockReturnValueOnce({ repaired: 'Einfacher Text', fixes: [] });
      mockTranslationRepository.countTranslationsByOrderId.mockResolvedValue({
        total: 2,
        translated: 2,
      });

      const job = makeJob(simpleJsonJobData);
      await worker.process(job);

      expect(
        mockTranslationCacheService.updateCacheTranslationsBulk,
      ).toHaveBeenCalledWith([
        { id: 200, language: 'de', translation: repairedCached },
      ]);
    });

    it('should NOT repair cache hits for non-ICU formats (e.g. chrome)', async () => {
      const chromeJobData: TranslationJobData = {
        ...icuJobData,
        formatType: FormatType.CHROME,
      };

      mockTranslationCacheService.getTranslationsBulk.mockResolvedValue({
        hits: new Map([
          ['key1', 'Hallo'],
          ['key2', 'Welt'],
        ]),
        misses: [],
        cacheEntries: new Map([
          ['key1', 300],
          ['key2', 301],
        ]),
      });
      mockTranslationRepository.countTranslationsByOrderId.mockResolvedValue({
        total: 2,
        translated: 2,
      });

      const job = makeJob(chromeJobData);
      await worker.process(job);

      expect(mockIcuParserService.repairQuoteEscaping).not.toHaveBeenCalled();
      expect(
        mockTranslationCacheService.updateCacheTranslationsBulk,
      ).not.toHaveBeenCalled();
    });

    it('should NOT call updateCacheTranslationsBulk when no repairs needed', async () => {
      mockTranslationCacheService.getTranslationsBulk.mockResolvedValue({
        hits: new Map([['key1', 'Korrekt']]),
        misses: ['key2'],
        cacheEntries: new Map([['key1', 400]]),
      });
      mockIcuParserService.repairQuoteEscaping.mockReturnValue({
        repaired: 'Korrekt',
        fixes: [],
      });
      mockTranslationRepository.countTranslationsByOrderId.mockResolvedValue({
        total: 2,
        translated: 2,
      });

      const job = makeJob(icuJobData);
      await worker.process(job);

      expect(
        mockTranslationCacheService.updateCacheTranslationsBulk,
      ).not.toHaveBeenCalled();
    });

    it('should NOT attempt cache repair when there are no cache hits', async () => {
      mockTranslationCacheService.getTranslationsBulk.mockResolvedValue({
        hits: new Map(),
        misses: ['key1', 'key2'],
        cacheEntries: new Map(),
      });
      mockTranslationRepository.countTranslationsByOrderId.mockResolvedValue({
        total: 2,
        translated: 2,
      });

      const job = makeJob(icuJobData);
      await worker.process(job);

      expect(
        mockTranslationCacheService.updateCacheTranslationsBulk,
      ).not.toHaveBeenCalled();
    });

    it('should handle cache update failure gracefully without throwing', async () => {
      mockTranslationCacheService.getTranslationsBulk.mockResolvedValue({
        hits: new Map([['key1', 'broken translation']]),
        misses: ['key2'],
        cacheEntries: new Map([['key1', 500]]),
      });
      mockIcuParserService.repairQuoteEscaping.mockReturnValue({
        repaired: 'fixed translation',
        fixes: ["re-escaped '{name}'"],
      });
      mockTranslationCacheService.updateCacheTranslationsBulk.mockRejectedValue(
        new Error('DB write error'),
      );
      mockTranslationRepository.countTranslationsByOrderId.mockResolvedValue({
        total: 2,
        translated: 2,
      });

      const job = makeJob(icuJobData);
      const result = await worker.process(job);

      expect(result.cachedCount).toBe(1);
    });

    it('should repair multiple cache hits and batch-update the DB', async () => {
      const threeKeyJobData: TranslationJobData = {
        ...baseJobData,
        formatType: FormatType.NEXT_INTL,
        keys: ['k1', 'k2', 'k3'],
        chunkContent: {
          k1: { message: "'{name}' is literal" },
          k2: { message: "'{placeholder}' too" },
          k3: { message: 'No ICU here' },
        },
      };

      mockTranslationCacheService.getTranslationsBulk.mockResolvedValue({
        hits: new Map([
          ['k1', `\u201E{name}\u201C ist literal`],
          ['k2', `\u201E{placeholder}\u201C auch`],
          ['k3', 'Kein ICU hier'],
        ]),
        misses: [],
        cacheEntries: new Map([
          ['k1', 601],
          ['k2', 602],
          ['k3', 603],
        ]),
      });
      mockTranslationRepository.findOrderTranslationsByKeys.mockResolvedValue([
        { id: 1, messageKey: 'k1', isTranslated: false },
        { id: 2, messageKey: 'k2', isTranslated: false },
        { id: 3, messageKey: 'k3', isTranslated: false },
      ]);
      mockIcuParserService.repairQuoteEscaping
        .mockReturnValueOnce({
          repaired: "'{name}' ist literal",
          fixes: ["re-escaped '{name}'"],
        })
        .mockReturnValueOnce({
          repaired: "'{placeholder}' auch",
          fixes: ["re-escaped '{placeholder}'"],
        })
        .mockReturnValueOnce({ repaired: 'Kein ICU hier', fixes: [] });
      mockTranslationRepository.countTranslationsByOrderId.mockResolvedValue({
        total: 3,
        translated: 3,
      });

      const job = makeJob(threeKeyJobData);
      await worker.process(job);

      expect(
        mockTranslationCacheService.updateCacheTranslationsBulk,
      ).toHaveBeenCalledWith([
        { id: 601, language: 'de', translation: "'{name}' ist literal" },
        {
          id: 602,
          language: 'de',
          translation: "'{placeholder}' auch",
        },
      ]);
    });
  });

  describe('translateBatchWithSplitRetry - edge cases', () => {
    it('should return empty object when content is empty', async () => {
      mockOrderRepository.findById.mockResolvedValue({
        id: 1,
        status: OrderStatus.IN_PROCESS,
      });

      const emptyContentJob = makeJob({
        ...baseJobData,
        keys: [],
        chunkContent: {},
      });

      mockTranslationRepository.findOrderTranslationsByKeys.mockResolvedValue(
        [],
      );

      const result = await worker.process(emptyContentJob);

      expect(mockOpenaiService.translateBatch).not.toHaveBeenCalled();
      expect(result).toEqual(expect.objectContaining({ translatedCount: 0 }));
    });

    it('should split batch and retry on timeout error', async () => {
      mockOrderRepository.findById.mockResolvedValue({
        id: 1,
        status: OrderStatus.IN_PROCESS,
      });

      const timeoutError = new Error('Request timed out');
      timeoutError.name = 'TimeoutError';

      let callCount = 0;
      mockOpenaiService.translateBatch.mockImplementation(
        ({ content }: { content: Record<string, unknown> }) => {
          callCount++;
          if (callCount === 1) {
            throw timeoutError;
          }
          const result: Record<string, { message: string }> = {};
          for (const key of Object.keys(content)) {
            result[key] = { message: `translated-${key}` };
          }
          return result;
        },
      );

      const job = makeJob(baseJobData);
      const result = await worker.process(job);

      expect(callCount).toBeGreaterThanOrEqual(3);
      expect(result.translatedCount).toBe(2);
    });

    it('should throw non-timeout errors without splitting', async () => {
      mockOrderRepository.findById.mockResolvedValue({
        id: 1,
        status: OrderStatus.IN_PROCESS,
      });

      const nonTimeoutError = new Error('Rate limit exceeded');
      mockOpenaiService.translateBatch.mockRejectedValue(nonTimeoutError);

      const job = makeJob(baseJobData, {
        attemptsMade: 0,
        opts: { attempts: 5 },
      });

      await expect(worker.process(job)).rejects.toThrow('Rate limit exceeded');
      expect(mockOpenaiService.translateBatch).toHaveBeenCalledTimes(1);
    });

    it('should throw timeout error when batch has only 1 entry (cannot split further)', async () => {
      mockOrderRepository.findById.mockResolvedValue({
        id: 1,
        status: OrderStatus.IN_PROCESS,
      });

      const singleKeyJob = makeJob(
        {
          ...baseJobData,
          keys: ['key1'],
          chunkContent: { key1: { message: 'Hello' } },
        },
        { attemptsMade: 0, opts: { attempts: 5 } },
      );

      mockTranslationCacheService.getTranslationsBulk.mockResolvedValue({
        hits: new Map(),
        misses: ['key1'],
        cacheEntries: new Map(),
      });

      const timeoutError = new Error('Request timed out');
      timeoutError.name = 'TimeoutError';
      mockOpenaiService.translateBatch.mockRejectedValue(timeoutError);

      await expect(worker.process(singleKeyJob)).rejects.toThrow(
        'Request timed out',
      );
      expect(mockOpenaiService.translateBatch).toHaveBeenCalledTimes(1);
    });

    it('should return merged results from both halves after split', async () => {
      mockOrderRepository.findById.mockResolvedValue({
        id: 1,
        status: OrderStatus.IN_PROCESS,
      });

      const fourKeyJob = makeJob({
        ...baseJobData,
        keys: ['a', 'b', 'c', 'd'],
        chunkContent: {
          a: { message: 'Alpha' },
          b: { message: 'Beta' },
          c: { message: 'Charlie' },
          d: { message: 'Delta' },
        },
      });

      mockTranslationRepository.findOrderTranslationsByKeys.mockResolvedValue([
        { id: 1, messageKey: 'a', isTranslated: false },
        { id: 2, messageKey: 'b', isTranslated: false },
        { id: 3, messageKey: 'c', isTranslated: false },
        { id: 4, messageKey: 'd', isTranslated: false },
      ]);
      mockTranslationCacheService.getTranslationsBulk.mockResolvedValue({
        hits: new Map(),
        misses: ['a', 'b', 'c', 'd'],
        cacheEntries: new Map(),
        canonicalSourceTexts: new Map([
          ['a', 'Alpha'],
          ['b', 'Beta'],
          ['c', 'Charlie'],
          ['d', 'Delta'],
        ]),
      });
      mockTranslationCacheService.setTranslationsBulk.mockResolvedValue(
        new Map([
          ['a', 1],
          ['b', 2],
          ['c', 3],
          ['d', 4],
        ]),
      );
      mockTranslationRepository.countTranslationsByOrderId.mockResolvedValue({
        total: 4,
        translated: 4,
      });

      const timeoutErr = new Error('timed out');
      mockOpenaiService.translateBatch
        .mockRejectedValueOnce(timeoutErr)
        .mockResolvedValueOnce({
          a: { message: 'A-de' },
          b: { message: 'B-de' },
        })
        .mockResolvedValueOnce({
          c: { message: 'C-de' },
          d: { message: 'D-de' },
        });

      const result = await worker.process(fourKeyJob);

      expect(result.newCount).toBe(4);
      expect(mockOpenaiService.translateBatch).toHaveBeenCalledTimes(3);
    });
  });

  describe('enforceCharLimits (via process with STORE_LISTING format)', () => {
    it('should truncate translated fields exceeding charLimits', async () => {
      const storeListing: TranslationJobData = {
        ...baseJobData,
        formatType: FormatType.STORE_LISTING,
        keys: ['appName', 'shortDesc'],
        chunkContent: {
          appName: { message: 'My App' },
          shortDesc: { message: 'A short description' },
        },
      };

      mockOrderRepository.findById.mockResolvedValue({
        id: 1,
        status: OrderStatus.IN_PROCESS,
      });
      mockTranslationCacheService.getTranslationsBulk.mockResolvedValue({
        hits: new Map(),
        misses: ['appName', 'shortDesc'],
        cacheEntries: new Map(),
      });
      // appName limit is 75 chars; return a translation that exceeds it
      const longAppName = 'A'.repeat(80) + ' extra words here';
      mockOpenaiService.translateBatch.mockResolvedValue({
        appName: { message: longAppName },
        shortDesc: { message: 'Kurze Beschreibung' },
      });
      mockTranslationCacheService.setTranslationsBulk.mockResolvedValue(
        new Map([
          ['appName', 1],
          ['shortDesc', 2],
        ]),
      );
      mockTranslationRepository.findOrderTranslationsByKeys.mockResolvedValue([
        { id: 1, messageKey: 'appName', isTranslated: false },
        { id: 2, messageKey: 'shortDesc', isTranslated: false },
      ]);
      mockTranslationRepository.countTranslationsByOrderId.mockResolvedValue({
        total: 2,
        translated: 2,
      });

      await worker.process(makeJob(storeListing));

      // The first arg to setTranslationsBulk is the translations map
      const translationsMap =
        mockTranslationCacheService.setTranslationsBulk.mock.calls[0][0];
      const storedAppName = translationsMap.get('appName').translation;
      expect(storedAppName.length).toBeLessThanOrEqual(75);
      expect(storedAppName).toContain('…');
      // shortDesc (18 chars) is under the 132 limit, should be unchanged
      const storedShortDesc = translationsMap.get('shortDesc').translation;
      expect(storedShortDesc).toBe('Kurze Beschreibung');
    });

    it('should NOT truncate fields that are within charLimits', async () => {
      const storeListing: TranslationJobData = {
        ...baseJobData,
        formatType: FormatType.STORE_LISTING,
        keys: ['appName'],
        chunkContent: {
          appName: { message: 'My App' },
        },
      };

      mockOrderRepository.findById.mockResolvedValue({
        id: 1,
        status: OrderStatus.IN_PROCESS,
      });
      mockTranslationCacheService.getTranslationsBulk.mockResolvedValue({
        hits: new Map(),
        misses: ['appName'],
        cacheEntries: new Map(),
      });
      mockOpenaiService.translateBatch.mockResolvedValue({
        appName: { message: 'Meine App' }, // 10 chars, well under 75
      });
      mockTranslationCacheService.setTranslationsBulk.mockResolvedValue(
        new Map([['appName', 1]]),
      );
      mockTranslationRepository.findOrderTranslationsByKeys.mockResolvedValue([
        { id: 1, messageKey: 'appName', isTranslated: false },
      ]);
      mockTranslationRepository.countTranslationsByOrderId.mockResolvedValue({
        total: 1,
        translated: 1,
      });

      await worker.process(makeJob(storeListing));

      const translationsMap =
        mockTranslationCacheService.setTranslationsBulk.mock.calls[0][0];
      expect(translationsMap.get('appName').translation).toBe('Meine App');
    });

    it('should NOT apply charLimits for formats without them (e.g. CHROME)', async () => {
      mockOrderRepository.findById.mockResolvedValue({
        id: 1,
        status: OrderStatus.IN_PROCESS,
      });
      mockTranslationCacheService.getTranslationsBulk.mockResolvedValue({
        hits: new Map(),
        misses: ['key1', 'key2'],
        cacheEntries: new Map(),
      });
      const longTranslation = 'W'.repeat(200);
      mockOpenaiService.translateBatch.mockResolvedValue({
        key1: { message: longTranslation },
        key2: { message: 'Welt' },
      });
      mockTranslationCacheService.setTranslationsBulk.mockResolvedValue(
        new Map([
          ['key1', 1],
          ['key2', 2],
        ]),
      );

      const job = makeJob(baseJobData); // uses FormatType.CHROME
      await worker.process(job);

      const translationsMap =
        mockTranslationCacheService.setTranslationsBulk.mock.calls[0][0];
      expect(translationsMap.get('key1').translation).toBe(longTranslation);
    });
  });

  describe('truncateAtWordBoundary (via enforceCharLimits)', () => {
    // Access private method directly for targeted unit testing
    const callTruncate = (w: any, text: string, maxLen: number): string =>
      w.truncateAtWordBoundary(text, maxLen);

    it('should return text unchanged when shorter than maxLength', () => {
      const result = callTruncate(worker, 'Short text', 100);
      expect(result).toBe('Short text');
    });

    it('should return text unchanged when exactly maxLength', () => {
      const text = 'Exact';
      const result = callTruncate(worker, text, 5);
      expect(result).toBe('Exact');
    });

    it('should truncate at the last space before the budget', () => {
      const text = 'Hello beautiful world of testing';
      // maxLength = 20, budget = 19 (20 - 1 for ellipsis)
      // text[0..19] = "Hello beautiful wor"
      // lastSpace at index 15 ("Hello beautiful")
      const result = callTruncate(worker, text, 20);
      expect(result).toBe('Hello beautiful…');
      expect(result.length).toBeLessThanOrEqual(20);
    });

    it('should truncate at budget + ellipsis when no space found', () => {
      const text = 'Superlongwordwithoutanyspaces';
      const result = callTruncate(worker, text, 10);
      // budget = 9, no space found, so substring(0, 9) + '…'
      expect(result).toBe('Superlong…');
      expect(result.length).toBe(10);
    });

    it('should fallback to substring when budget <= 0 (maxLength = 1)', () => {
      const text = 'Hello world';
      // maxLength=1, budget = 1-1 = 0, so budget <= 0 → substring(0,1)
      const result = callTruncate(worker, text, 1);
      expect(result).toBe('H');
    });

    it('should truncate at newline boundary when it is closer', () => {
      const text = 'First line\nSecond line is much longer';
      // maxLength = 15, budget = 14
      // lastSpace at index 11 ("Second" starts after \n)
      // lastNewline at index 10
      // breakPoint = max(11, 10) = 11 → "First line\n" trimEnd → "First line"
      const result = callTruncate(worker, text, 15);
      expect(result.length).toBeLessThanOrEqual(15);
      expect(result).toContain('…');
    });
  });

  describe('isTimeoutError (private, tested via translateBatchWithSplitRetry behavior)', () => {
    // Access private method directly for targeted unit testing
    const callIsTimeout = (w: any, err: unknown): boolean =>
      w.isTimeoutError(err);

    it('should return true when error name includes "timeout"', () => {
      const err = new Error('something');
      err.name = 'TimeoutError';
      expect(callIsTimeout(worker, err)).toBe(true);
    });

    it('should return true when error message includes "timed out"', () => {
      const err = new Error('Request timed out after 30s');
      expect(callIsTimeout(worker, err)).toBe(true);
    });

    it('should return true for APIConnectionTimeoutError name', () => {
      const err = new Error('connection failed');
      err.name = 'APIConnectionTimeoutError';
      expect(callIsTimeout(worker, err)).toBe(true);
    });

    it('should return false for non-timeout errors', () => {
      const err = new Error('Rate limit exceeded');
      err.name = 'RateLimitError';
      expect(callIsTimeout(worker, err)).toBe(false);
    });

    it('should return false for null/undefined', () => {
      expect(callIsTimeout(worker, null)).toBe(false);
      expect(callIsTimeout(worker, undefined)).toBe(false);
    });

    it('should return false for non-Error objects', () => {
      expect(callIsTimeout(worker, { code: 'ETIMEOUT' })).toBe(false);
      expect(callIsTimeout(worker, 'timeout string')).toBe(false);
    });
  });

  describe('isAllowedUnchanged (private)', () => {
    const callIsAllowed = (w: any, text: string): boolean =>
      w.isAllowedUnchanged(text);

    it('should return true for empty/whitespace-only text', () => {
      expect(callIsAllowed(worker, '')).toBe(true);
      expect(callIsAllowed(worker, '   ')).toBe(true);
    });

    it('should return true for URLs', () => {
      expect(callIsAllowed(worker, 'https://example.com/path')).toBe(true);
      expect(callIsAllowed(worker, 'http://localhost:3000')).toBe(true);
    });

    it('should return true for emails', () => {
      expect(callIsAllowed(worker, 'user@example.com')).toBe(true);
    });

    it('should return true for single curly brace placeholders', () => {
      expect(callIsAllowed(worker, '{count} items')).toBe(true);
    });

    it('should return true for double curly brace placeholders', () => {
      expect(callIsAllowed(worker, '{{name}}')).toBe(true);
    });

    it('should return true for dollar-sign tokens ($VAR$)', () => {
      expect(callIsAllowed(worker, '$USER_NAME$')).toBe(true);
    });

    it('should return true for positional dollar tokens ($1)', () => {
      expect(callIsAllowed(worker, '$1')).toBe(true);
      expect(callIsAllowed(worker, 'Replace $2 here')).toBe(true);
    });

    it('should return true for uppercase acronyms', () => {
      expect(callIsAllowed(worker, 'JSON')).toBe(true);
      expect(callIsAllowed(worker, 'API')).toBe(true);
      expect(callIsAllowed(worker, 'HTTP/2')).toBe(true);
    });

    it('should return true for camelCase identifiers', () => {
      expect(callIsAllowed(worker, 'pageNotFound')).toBe(true);
      expect(callIsAllowed(worker, 'myAppName')).toBe(true);
    });

    it('should return true for format labels like "A:"', () => {
      expect(callIsAllowed(worker, 'A:')).toBe(true);
    });

    it('should return false for normal translatable text', () => {
      expect(callIsAllowed(worker, 'Hello world')).toBe(false);
      expect(callIsAllowed(worker, 'Click here to continue')).toBe(false);
      expect(callIsAllowed(worker, 'Save your progress')).toBe(false);
    });
  });

  describe('needsUnchangedRetry (private)', () => {
    const callNeedsRetry = (
      w: any,
      source: string,
      translated: string | undefined,
      srcLang: string,
      tgtLang: string,
    ): boolean => w.needsUnchangedRetry(source, translated, srcLang, tgtLang);

    it('should return false when translatedText is undefined', () => {
      expect(callNeedsRetry(worker, 'Hello', undefined, 'en', 'de')).toBe(
        false,
      );
    });

    it('should return false when source and target language are the same', () => {
      expect(callNeedsRetry(worker, 'Hello', 'Hello', 'en', 'en')).toBe(false);
    });

    it('should return false when source differs from translation', () => {
      expect(callNeedsRetry(worker, 'Hello', 'Hallo', 'en', 'de')).toBe(false);
    });

    it('should return false when source is empty/whitespace', () => {
      expect(callNeedsRetry(worker, '   ', '   ', 'en', 'de')).toBe(false);
    });

    it('should return true when source equals translation and text is translatable', () => {
      expect(
        callNeedsRetry(worker, 'Hello world', 'Hello world', 'en', 'de'),
      ).toBe(true);
    });

    it('should return false when source equals translation but text is an allowed unchanged value (URL)', () => {
      expect(
        callNeedsRetry(
          worker,
          'https://example.com',
          'https://example.com',
          'en',
          'de',
        ),
      ).toBe(false);
    });

    it('should return false when source equals translation but text is an acronym', () => {
      expect(callNeedsRetry(worker, 'JSON', 'JSON', 'en', 'de')).toBe(false);
    });

    it('should handle trimming of whitespace for comparison', () => {
      expect(
        callNeedsRetry(
          worker,
          '  Hello world  ',
          '  Hello world  ',
          'en',
          'de',
        ),
      ).toBe(true);
    });
  });

  describe('process - order in terminal state (IN_PROCESS continues)', () => {
    it('should proceed with translation when order is IN_PROCESS', async () => {
      mockOrderRepository.findById.mockResolvedValue({
        id: 1,
        status: OrderStatus.IN_PROCESS,
      });

      const job = makeJob(baseJobData);
      const result = await worker.process(job);

      expect(mockOpenaiService.translateBatch).toHaveBeenCalled();
      expect(result.translatedCount).toBe(2);
    });

    it('should proceed when order is null (not found)', async () => {
      mockOrderRepository.findById.mockResolvedValue(null);

      const job = makeJob(baseJobData);
      const result = await worker.process(job);

      // null order does not match CANCELED or REFUNDED, so processing continues
      expect(mockOpenaiService.translateBatch).toHaveBeenCalled();
      expect(result.translatedCount).toBe(2);
    });
  });
});
