import { beforeEach, describe, it, expect, vi } from 'vitest';
import { Test, TestingModule } from '@nestjs/testing';
import { getQueueToken } from '@nestjs/bullmq';
import { ORDER_REPOSITORY } from '../../../src/orders/infrastructure/persistence/order.repository';
import { ConfigService } from '@nestjs/config';
import { TokenizerService } from '../../../src/workers/services/tokenizer.service';
import { OpenAIService } from '../../../src/openai/openai.service';
import { PricingService } from '../../../src/orders/services/pricing.service';
import { ResendService } from '../../../src/resend/resend.service';
import { NextjsPricingService } from '../../../src/orders/services/nextjs-pricing.service';
import { FormatDetectorService } from '../../../src/workers/services/format-detector.service';
import { NestedJsonHandlerService } from '../../../src/workers/services/nested-json-handler.service';
import { FileProcessorWorker } from '../../../src/workers/processors/file-processor.worker';
import { DEAD_LETTER_QUEUE } from '../../../src/queue/queue.constants';
import { OrderStatus } from '../../../src/orders/domain/order-status.enum';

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

const mockDownload = vi.fn();
vi.mock('@supabase/supabase-js', () => ({
  createClient: vi.fn(() => ({
    storage: {
      from: vi.fn(() => ({
        download: mockDownload,
      })),
    },
  })),
}));

describe('FileProcessorWorker', () => {
  let worker: FileProcessorWorker;
  let mockTokenizerService: { countTokens: ReturnType<typeof vi.fn> };
  let mockOpenaiService: { detectLanguage: ReturnType<typeof vi.fn> };
  let mockOrderRepository: {
    findById: ReturnType<typeof vi.fn>;
    update: ReturnType<typeof vi.fn>;
  };
  let mockConfigService: { getOrThrow: ReturnType<typeof vi.fn> };
  let mockPricingService: {
    calculatePricePerLanguage: ReturnType<typeof vi.fn>;
  };
  let mockDeadLetterQueue: { add: ReturnType<typeof vi.fn> };
  let mockResendService: { sendMail: ReturnType<typeof vi.fn> };
  let mockNextjsPricingService: {
    calculatePricePerLanguage: ReturnType<typeof vi.fn>;
  };
  let mockFormatDetectorService: { detect: ReturnType<typeof vi.fn> };
  let mockNestedJsonHandlerService: {
    flatten: ReturnType<typeof vi.fn>;
    unflatten: ReturnType<typeof vi.fn>;
  };

  const baseJobData = {
    orderUUID: 'ord-uuid-1',
    orderId: 1,
    filePath: 'ord-uuid-1/en.json',
    keyCount: 3,
  };
  const mockFileContent = {
    key1: { message: 'Hello' },
    key2: { message: 'World' },
    key3: { message: 'Test' },
  };

  beforeEach(async () => {
    vi.clearAllMocks();

    mockDownload.mockResolvedValue({
      data: new Blob([JSON.stringify(mockFileContent)]),
      error: null,
    });

    mockTokenizerService = { countTokens: vi.fn().mockReturnValue(10) };
    mockOpenaiService = { detectLanguage: vi.fn().mockResolvedValue('en') };
    mockOrderRepository = {
      findById: vi.fn(),
      update: vi.fn().mockResolvedValue(undefined),
    };
    mockConfigService = {
      getOrThrow: vi.fn((key: string) => {
        const config: Record<string, string> = {
          'file.supabaseUrl': 'https://test.supabase.co',
          'file.supabaseServiceRoleKey': 'test-service-role-key',
        };
        return config[key];
      }),
    };
    mockPricingService = {
      calculatePricePerLanguage: vi.fn().mockReturnValue(5.99),
    };
    mockDeadLetterQueue = { add: vi.fn().mockResolvedValue(undefined) };
    mockResendService = { sendMail: vi.fn().mockResolvedValue(undefined) };
    mockNextjsPricingService = {
      calculatePricePerLanguage: vi.fn().mockReturnValue(11.99),
    };
    mockFormatDetectorService = {
      detect: vi.fn().mockReturnValue({
        formatType: 'chrome',
        hasICU: false,
        nestingDepth: 1,
        hasPluralisation: false,
      }),
    };
    mockNestedJsonHandlerService = {
      flatten: vi
        .fn()
        .mockImplementation((obj: Record<string, unknown>) => obj),
      unflatten: vi
        .fn()
        .mockImplementation((obj: Record<string, unknown>) => obj),
    };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        FileProcessorWorker,
        { provide: TokenizerService, useValue: mockTokenizerService },
        { provide: OpenAIService, useValue: mockOpenaiService },
        { provide: ORDER_REPOSITORY, useValue: mockOrderRepository },
        { provide: ConfigService, useValue: mockConfigService },
        { provide: PricingService, useValue: mockPricingService },
        { provide: NextjsPricingService, useValue: mockNextjsPricingService },
        { provide: FormatDetectorService, useValue: mockFormatDetectorService },
        {
          provide: NestedJsonHandlerService,
          useValue: mockNestedJsonHandlerService,
        },
        {
          provide: getQueueToken(DEAD_LETTER_QUEUE),
          useValue: mockDeadLetterQueue,
        },
        { provide: ResendService, useValue: mockResendService },
      ],
    }).compile();

    module.useLogger(false);
    worker = module.get<FileProcessorWorker>(FileProcessorWorker);
  });

  describe('should be defined', () => {
    it('should be defined', () => {
      expect(worker).toBeDefined();
    });
  });

  describe('process - happy path', () => {
    it('should download file, count tokens, detect language, and update order', async () => {
      const job = makeJob(baseJobData);
      const result = await worker.process(job);

      expect(mockOrderRepository.update).toHaveBeenCalledWith(
        baseJobData.orderId,
        expect.objectContaining({
          tokenCount: 30,
          pricePerLanguage: '5.9900',
          sourceLanguage: 'en',
        }),
      );
      expect(result.tokenCount).toBe(30);
      expect(result.pricePerLanguage).toBe(5.99);
      expect(result.detectedLanguage).toBe('en');
    });

    it('should return correct result shape: tokenCount, pricePerLanguage, detectedLanguage', async () => {
      mockTokenizerService.countTokens.mockReturnValue(5);
      mockPricingService.calculatePricePerLanguage.mockReturnValue(4.5);

      const job = makeJob(baseJobData);
      const result = await worker.process(job);

      expect(result).toEqual({
        tokenCount: 15,
        pricePerLanguage: 4.5,
        detectedLanguage: 'en',
      });
    });
  });

  describe('process - token counting', () => {
    it('should count tokens for each message value', async () => {
      const job = makeJob(baseJobData);
      await worker.process(job);

      expect(mockTokenizerService.countTokens).toHaveBeenCalledTimes(3);
      expect(mockTokenizerService.countTokens).toHaveBeenCalledWith('Hello');
      expect(mockTokenizerService.countTokens).toHaveBeenCalledWith('World');
      expect(mockTokenizerService.countTokens).toHaveBeenCalledWith('Test');
    });

    it('should skip non-object or missing message keys', async () => {
      mockDownload.mockResolvedValue({
        data: new Blob([
          JSON.stringify({
            key1: { message: 'Only' },
            key2: 'not an object',
            key3: null,
          }),
        ]),
        error: null,
      });

      const job = makeJob(baseJobData);
      await worker.process(job);

      expect(mockTokenizerService.countTokens).toHaveBeenCalledTimes(1);
      expect(mockTokenizerService.countTokens).toHaveBeenCalledWith('Only');
    });

    it('should accumulate total tokens across all messages', async () => {
      mockTokenizerService.countTokens
        .mockReturnValueOnce(1)
        .mockReturnValueOnce(2)
        .mockReturnValueOnce(3);

      const job = makeJob(baseJobData);
      const result = await worker.process(job);

      expect(result.tokenCount).toBe(6);
    });
  });

  describe('process - language detection', () => {
    it('should sample first 10 messages for language detection', async () => {
      const manyKeys: Record<string, { message: string }> = {};
      for (let i = 0; i < 15; i++) {
        manyKeys[`key${i}`] = { message: `Text ${i}` };
      }
      mockDownload.mockResolvedValue({
        data: new Blob([JSON.stringify(manyKeys)]),
        error: null,
      });
      mockTokenizerService.countTokens.mockReturnValue(1);

      const job = makeJob({ ...baseJobData, keyCount: 15 });
      await worker.process(job);

      const sampleText = Array.from({ length: 10 }, (_, i) => `Text ${i}`).join(
        ' ',
      );
      expect(mockOpenaiService.detectLanguage).toHaveBeenCalledWith(sampleText);
    });

    it('should default to "en" when language detection fails', async () => {
      mockOpenaiService.detectLanguage.mockRejectedValue(
        new Error('API error'),
      );

      const job = makeJob(baseJobData);
      const result = await worker.process(job);

      expect(result.detectedLanguage).toBe('en');
    });

    it('should call OpenAI detectLanguage with concatenated sample text', async () => {
      const job = makeJob(baseJobData);
      await worker.process(job);

      expect(mockOpenaiService.detectLanguage).toHaveBeenCalledWith(
        'Hello World Test',
      );
    });
  });

  describe('process - order update', () => {
    it('should update order with tokenCount, pricePerLanguage, sourceLanguage', async () => {
      mockOpenaiService.detectLanguage.mockResolvedValue('de');

      const job = makeJob(baseJobData);
      await worker.process(job);

      expect(mockOrderRepository.update).toHaveBeenCalledWith(
        1,
        expect.objectContaining({
          tokenCount: 30,
          pricePerLanguage: '5.9900',
          sourceLanguage: 'de',
        }),
      );
    });

    it('should format pricePerLanguage with toFixed(4)', async () => {
      mockPricingService.calculatePricePerLanguage.mockReturnValue(3.14159);

      const job = makeJob(baseJobData);
      await worker.process(job);

      expect(mockOrderRepository.update).toHaveBeenCalledWith(
        baseJobData.orderId,
        expect.objectContaining({ pricePerLanguage: '3.1416' }),
      );
    });
  });

  describe('process - file download', () => {
    it('should download from correct Supabase bucket and path', async () => {
      const job = makeJob(baseJobData);
      await worker.process(job);

      expect(mockDownload).toHaveBeenCalled();
      expect(mockConfigService.getOrThrow).toHaveBeenCalledWith(
        'file.supabaseUrl',
        expect.any(Object),
      );
      expect(mockConfigService.getOrThrow).toHaveBeenCalledWith(
        'file.supabaseServiceRoleKey',
        expect.any(Object),
      );
    });

    it('should throw when Supabase returns an error', async () => {
      mockDownload.mockResolvedValue({
        data: null,
        error: { message: 'File not found' },
      });

      const job = makeJob(baseJobData);
      await expect(worker.process(job)).rejects.toThrow();
    });

    it('should throw when Supabase returns no data', async () => {
      mockDownload.mockResolvedValue({ data: null, error: null });

      const job = makeJob(baseJobData);
      await expect(worker.process(job)).rejects.toThrow(/No data returned/);
    });
  });

  describe('handleJobFailure - BullMQ resilience', () => {
    it('should NOT trigger failure handling on non-final attempt', async () => {
      mockDownload.mockRejectedValue(new Error('Download failed'));
      const nonFinalJob = makeJob(baseJobData, {
        attemptsMade: 0,
        opts: { attempts: 5 },
      });

      await expect(worker.process(nonFinalJob)).rejects.toThrow();
      expect(mockOrderRepository.update).not.toHaveBeenCalled();
    });

    it('should mark order FAILED and send email on final attempt', async () => {
      mockDownload.mockRejectedValue(new Error('Download failed'));
      mockOrderRepository.findById.mockResolvedValue({
        id: 1,
        email: 'u@test.com',
        status: OrderStatus.IN_PROCESS,
      });
      const finalJob = makeJob(baseJobData, {
        attemptsMade: 4,
        opts: { attempts: 5 },
      });

      await expect(worker.process(finalJob)).rejects.toThrow();
      expect(mockOrderRepository.update).toHaveBeenCalledWith(
        baseJobData.orderId,
        {
          status: OrderStatus.FAILED,
          errorMessage: 'Download failed',
        },
      );
      expect(mockResendService.sendMail).toHaveBeenCalled();
    });

    it('should add to DLQ on final attempt', async () => {
      mockDownload.mockRejectedValue(new Error('Download failed'));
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
      expect(mockDeadLetterQueue.add).toHaveBeenCalled();
    });

    it('should gracefully handle order lookup failure', async () => {
      mockDownload.mockRejectedValue(new Error('Download failed'));
      mockOrderRepository.findById.mockRejectedValue(
        new Error('DB connection lost'),
      );
      const finalJob = makeJob(baseJobData, {
        attemptsMade: 4,
        opts: { attempts: 5 },
      });

      await expect(worker.process(finalJob)).rejects.toThrow('Download failed');
      expect(mockOrderRepository.update).toHaveBeenCalled();
      expect(mockDeadLetterQueue.add).toHaveBeenCalled();
    });

    it('should gracefully handle order update failure', async () => {
      mockDownload.mockRejectedValue(new Error('Download failed'));
      mockOrderRepository.findById.mockResolvedValue({
        id: 1,
        email: null,
        status: OrderStatus.IN_PROCESS,
      });
      mockOrderRepository.update.mockRejectedValue(new Error('DB write error'));
      const finalJob = makeJob(baseJobData, {
        attemptsMade: 4,
        opts: { attempts: 5 },
      });

      await expect(worker.process(finalJob)).rejects.toThrow('Download failed');
      expect(mockDeadLetterQueue.add).toHaveBeenCalled();
    });

    it('should gracefully handle email send failure', async () => {
      mockDownload.mockRejectedValue(new Error('Download failed'));
      mockOrderRepository.findById.mockResolvedValue({
        id: 1,
        email: 'u@test.com',
        status: OrderStatus.IN_PROCESS,
      });
      mockResendService.sendMail.mockRejectedValue(new Error('Resend error'));
      const finalJob = makeJob(baseJobData, {
        attemptsMade: 4,
        opts: { attempts: 5 },
      });

      await expect(worker.process(finalJob)).rejects.toThrow('Download failed');
      expect(mockOrderRepository.update).toHaveBeenCalledWith(
        baseJobData.orderId,
        {
          status: OrderStatus.FAILED,
          errorMessage: 'Download failed',
        },
      );
      expect(mockDeadLetterQueue.add).toHaveBeenCalled();
    });

    it('should gracefully handle DLQ enqueue failure', async () => {
      mockDownload.mockRejectedValue(new Error('Download failed'));
      mockOrderRepository.findById.mockResolvedValue({
        id: 1,
        email: null,
        status: OrderStatus.IN_PROCESS,
      });
      mockDeadLetterQueue.add.mockRejectedValue(
        new Error('DLQ connection error'),
      );
      const finalJob = makeJob(baseJobData, {
        attemptsMade: 4,
        opts: { attempts: 5 },
      });

      await expect(worker.process(finalJob)).rejects.toThrow('Download failed');
      expect(mockOrderRepository.update).toHaveBeenCalled();
    });
  });
});
