import { beforeEach, describe, it, expect, vi } from 'vitest';
import { Test, TestingModule } from '@nestjs/testing';
import { getQueueToken } from '@nestjs/bullmq';
import { ORDER_REPOSITORY } from '../../../src/orders/infrastructure/persistence/order.repository';
import { TRANSLATION_REPOSITORY } from '../../../src/translations/infrastructure/persistence/translation.repository';
import { ConfigService } from '@nestjs/config';
import { ResendService } from '../../../src/resend/resend.service';
import { ActivityLogService } from '../../../src/activity-log/activity-log.service';
import { NestedJsonHandlerService } from '../../../src/workers/services/nested-json-handler.service';
import { TranslationSchedulerWorker } from '../../../src/workers/processors/translation-scheduler.worker';
import {
  TRANSLATION_QUEUE,
  DEAD_LETTER_QUEUE,
} from '../../../src/queue/queue.constants';
import { ActivityType } from '../../../src/activity-log/domain/activity-log';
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

function buildMockFileContent(
  numKeys: number,
): Record<string, { message: string }> {
  const out: Record<string, { message: string }> = {};
  for (let i = 0; i < numKeys; i++) {
    out[`key${i}`] = { message: `Message ${i}` };
  }
  return out;
}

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

describe('TranslationSchedulerWorker', () => {
  let worker: TranslationSchedulerWorker;
  let mockOrderRepository: {
    findById: ReturnType<typeof vi.fn>;
    update: ReturnType<typeof vi.fn>;
  };
  let mockTranslationRepository: {
    createOrderTranslationsBulk: ReturnType<typeof vi.fn>;
  };
  let mockTranslationQueue: { add: ReturnType<typeof vi.fn> };
  let mockDeadLetterQueue: { add: ReturnType<typeof vi.fn> };
  let mockConfigService: {
    get: ReturnType<typeof vi.fn>;
    getOrThrow: ReturnType<typeof vi.fn>;
  };
  let mockResendService: { sendMail: ReturnType<typeof vi.fn> };
  let mockActivityLogService: { log: ReturnType<typeof vi.fn> };
  let mockNestedJsonHandlerService: {
    flatten: ReturnType<typeof vi.fn>;
    unflatten: ReturnType<typeof vi.fn>;
  };

  const baseJobData = { orderUUID: 'ord-uuid-1', orderId: 1 };
  const defaultOrder = {
    id: 1,
    uuid: 'ord-uuid-1',
    targetLanguages: ['de', 'fr'],
    sourceLanguage: 'en',
    userId: null,
  };

  beforeEach(async () => {
    vi.clearAllMocks();

    mockDownload.mockResolvedValue({
      data: new Blob([JSON.stringify(buildMockFileContent(10))]),
      error: null,
    });

    mockOrderRepository = {
      findById: vi.fn().mockResolvedValue(defaultOrder),
      update: vi.fn().mockResolvedValue(undefined),
    };
    mockTranslationRepository = {
      createOrderTranslationsBulk: vi.fn().mockResolvedValue(undefined),
    };
    mockTranslationQueue = { add: vi.fn().mockResolvedValue(undefined) };
    mockDeadLetterQueue = { add: vi.fn().mockResolvedValue(undefined) };
    mockConfigService = {
      get: vi.fn((key: string) => {
        const config: Record<string, string> = {
          'file.supabaseUrl': 'https://test.supabase.co',
          'file.supabaseServiceRoleKey': 'test-service-role-key',
        };
        return config[key];
      }),
      getOrThrow: vi.fn((key: string) => {
        const val = mockConfigService.get(key);
        if (val === undefined) throw new Error(`Missing config: ${key}`);
        return val;
      }),
    };
    mockResendService = { sendMail: vi.fn().mockResolvedValue(undefined) };
    mockActivityLogService = { log: vi.fn().mockResolvedValue({ id: 1 }) };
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
        TranslationSchedulerWorker,
        { provide: ORDER_REPOSITORY, useValue: mockOrderRepository },
        {
          provide: TRANSLATION_REPOSITORY,
          useValue: mockTranslationRepository,
        },
        {
          provide: getQueueToken(TRANSLATION_QUEUE),
          useValue: mockTranslationQueue,
        },
        {
          provide: getQueueToken(DEAD_LETTER_QUEUE),
          useValue: mockDeadLetterQueue,
        },
        { provide: ConfigService, useValue: mockConfigService },
        { provide: ResendService, useValue: mockResendService },
        { provide: ActivityLogService, useValue: mockActivityLogService },
        {
          provide: NestedJsonHandlerService,
          useValue: mockNestedJsonHandlerService,
        },
      ],
    }).compile();

    module.useLogger(false);
    worker = module.get<TranslationSchedulerWorker>(TranslationSchedulerWorker);
  });

  describe('should be defined', () => {
    it('should be defined', () => {
      expect(worker).toBeDefined();
    });
  });

  describe('process - terminal state guards', () => {
    it('should skip processing when order is CANCELED', async () => {
      mockOrderRepository.findById.mockResolvedValue({
        ...defaultOrder,
        status: OrderStatus.CANCELED,
      });

      const job = makeJob(baseJobData);
      const result = await worker.process(job);

      expect(result).toEqual({
        totalChunks: 0,
        totalLanguages: 0,
        jobsScheduled: 0,
      });
      expect(mockTranslationQueue.add).not.toHaveBeenCalled();
    });

    it('should skip processing when order is REFUNDED', async () => {
      mockOrderRepository.findById.mockResolvedValue({
        ...defaultOrder,
        status: OrderStatus.REFUNDED,
      });

      const job = makeJob(baseJobData);
      const result = await worker.process(job);

      expect(result).toEqual({
        totalChunks: 0,
        totalLanguages: 0,
        jobsScheduled: 0,
      });
      expect(mockTranslationQueue.add).not.toHaveBeenCalled();
    });
  });

  describe('process - happy path', () => {
    it('should fetch order, download file, and dispatch translation jobs', async () => {
      const job = makeJob(baseJobData);
      const result = await worker.process(job);

      expect(mockOrderRepository.findById).toHaveBeenCalledWith(
        baseJobData.orderId,
      );
      expect(mockTranslationQueue.add).toHaveBeenCalled();
      expect(result.totalChunks).toBe(1);
      expect(result.totalLanguages).toBe(2);
      expect(result.jobsScheduled).toBe(2);
    });

    it('should update order status to IN_PROCESS', async () => {
      const job = makeJob(baseJobData);
      await worker.process(job);

      expect(mockOrderRepository.update).toHaveBeenCalledWith(
        baseJobData.orderId,
        {
          status: OrderStatus.IN_PROCESS,
        },
      );
    });

    it('should log TRANSLATION_STARTED activity', async () => {
      const job = makeJob(baseJobData);
      await worker.process(job);

      expect(mockActivityLogService.log).toHaveBeenCalledWith({
        userId: null,
        action: ActivityType.TRANSLATION_STARTED,
        metadata: expect.objectContaining({
          orderUUID: baseJobData.orderUUID,
          targetLanguages: ['de', 'fr'],
          keyCount: 10,
          totalChunks: 1,
          jobsScheduled: 2,
        }),
      });
    });
  });

  describe('process - chunking algorithm (MAX_KEYS_PER_CHUNK=40)', () => {
    it('should create 1 chunk for 40 or fewer keys', async () => {
      mockDownload.mockResolvedValue({
        data: new Blob([JSON.stringify(buildMockFileContent(40))]),
        error: null,
      });

      const job = makeJob(baseJobData);
      const result = await worker.process(job);

      expect(result.totalChunks).toBe(1);
    });

    it('should create 2 chunks for 41-80 keys', async () => {
      mockDownload.mockResolvedValue({
        data: new Blob([JSON.stringify(buildMockFileContent(41))]),
        error: null,
      });

      const job = makeJob(baseJobData);
      const result = await worker.process(job);

      expect(result.totalChunks).toBe(2);
    });

    it('should create correct number of chunks for large files', async () => {
      mockDownload.mockResolvedValue({
        data: new Blob([JSON.stringify(buildMockFileContent(120))]),
        error: null,
      });

      const job = makeJob(baseJobData);
      const result = await worker.process(job);

      expect(result.totalChunks).toBe(3);
    });

    it('should distribute keys evenly across chunks', async () => {
      mockDownload.mockResolvedValue({
        data: new Blob([JSON.stringify(buildMockFileContent(100))]),
        error: null,
      });

      const job = makeJob(baseJobData);
      await worker.process(job);

      const addCalls = mockTranslationQueue.add.mock.calls;
      const chunkSizes = addCalls.map((call) => (call[1] as any).keys.length);
      expect(chunkSizes.length).toBe(6);
      expect(chunkSizes.filter((s) => s === 40)).toHaveLength(4);
      expect(chunkSizes.filter((s) => s === 20)).toHaveLength(2);
    });
  });

  describe('process - bulk record creation', () => {
    it('should create OrderTranslation records for every key x language combination', async () => {
      const job = makeJob(baseJobData);
      await worker.process(job);

      expect(
        mockTranslationRepository.createOrderTranslationsBulk,
      ).toHaveBeenCalled();
      const records =
        mockTranslationRepository.createOrderTranslationsBulk.mock.calls[0][0];
      expect(records).toHaveLength(10 * 2);
      const keys = new Set(records.map((r: any) => r.messageKey));
      const langs = new Set(records.map((r: any) => r.language));
      expect(keys.size).toBe(10);
      expect(langs).toEqual(new Set(['de', 'fr']));
    });

    it('should skip createOrderTranslationsBulk when no records to create', async () => {
      mockDownload.mockResolvedValue({
        data: new Blob([JSON.stringify({})]),
        error: null,
      });

      const job = makeJob(baseJobData);
      const result = await worker.process(job);

      expect(
        mockTranslationRepository.createOrderTranslationsBulk,
      ).not.toHaveBeenCalled();
      expect(result.jobsScheduled).toBe(0);
    });
  });

  describe('process - queue orchestration', () => {
    it('should dispatch one job per chunk per target language', async () => {
      mockDownload.mockResolvedValue({
        data: new Blob([JSON.stringify(buildMockFileContent(60))]),
        error: null,
      });

      const job = makeJob(baseJobData);
      const result = await worker.process(job);

      expect(result.totalChunks).toBe(2);
      expect(result.totalLanguages).toBe(2);
      expect(result.jobsScheduled).toBe(4);
      expect(mockTranslationQueue.add).toHaveBeenCalledTimes(4);
    });

    it('should embed chunkContent in each job payload', async () => {
      const job = makeJob(baseJobData);
      await worker.process(job);

      const firstCall = mockTranslationQueue.add.mock.calls[0];
      const payload = firstCall[1] as any;
      expect(payload.chunkContent).toBeDefined();
      expect(Object.keys(payload.chunkContent)).toEqual(
        expect.arrayContaining(payload.keys),
      );
    });

    it('should set deterministic jobId for idempotent scheduling', async () => {
      const job = makeJob(baseJobData);
      await worker.process(job);

      const addCalls = mockTranslationQueue.add.mock.calls;
      for (const call of addCalls) {
        const jobName = call[0] as string;
        const opts = call[2] as any;
        // jobId should match the job name and follow the deterministic pattern
        expect(opts.jobId).toBe(jobName);
        expect(opts.jobId).toMatch(/^translate-ord-uuid-1-(de|fr)-\d+$/);
      }
    });

    it('should produce unique jobIds across languages and chunks', async () => {
      mockDownload.mockResolvedValue({
        data: new Blob([JSON.stringify(buildMockFileContent(60))]),
        error: null,
      });

      const job = makeJob(baseJobData);
      await worker.process(job);

      const jobIds = mockTranslationQueue.add.mock.calls.map(
        (call: any) => call[2].jobId,
      );
      const uniqueIds = new Set(jobIds);
      expect(uniqueIds.size).toBe(jobIds.length);
    });

    it('should set retry config: attempts=5, exponential backoff delay=5000', async () => {
      const job = makeJob(baseJobData);
      await worker.process(job);

      const addCall = mockTranslationQueue.add.mock.calls[0];
      expect(addCall[2]).toMatchObject({
        attempts: 5,
        backoff: { type: 'exponential', delay: 5000 },
      });
    });

    it('should return correct totalChunks, totalLanguages, jobsScheduled', async () => {
      const job = makeJob(baseJobData);
      const result = await worker.process(job);

      expect(result).toEqual({
        totalChunks: 1,
        totalLanguages: 2,
        jobsScheduled: 2,
      });
    });
  });

  describe('process - error handling', () => {
    it('should throw when order is not found', async () => {
      mockOrderRepository.findById.mockResolvedValue(null);
      const job = makeJob(baseJobData);

      await expect(worker.process(job)).rejects.toThrow('not found');
    });

    it('should throw when order has no target languages', async () => {
      mockOrderRepository.findById.mockResolvedValue({
        ...defaultOrder,
        targetLanguages: [],
      });
      const job = makeJob(baseJobData);

      await expect(worker.process(job)).rejects.toThrow('no target languages');
    });

    it('should throw when file download fails', async () => {
      mockDownload.mockResolvedValue({
        data: null,
        error: { message: 'Not found' },
      });

      const job = makeJob(baseJobData);
      await expect(worker.process(job)).rejects.toThrow();
    });
  });

  describe('handleJobFailure - BullMQ resilience', () => {
    it('should NOT mark order FAILED on non-final attempt', async () => {
      mockOrderRepository.findById.mockResolvedValue(null);
      const nonFinalJob = makeJob(baseJobData, {
        attemptsMade: 0,
        opts: { attempts: 5 },
      });

      await expect(worker.process(nonFinalJob)).rejects.toThrow();
      expect(mockOrderRepository.update).not.toHaveBeenCalled();
    });

    it('should mark order FAILED and send email on final attempt', async () => {
      mockOrderRepository.findById.mockResolvedValue({
        ...defaultOrder,
        email: 'u@test.com',
        status: OrderStatus.IN_PROCESS,
      });
      mockDownload.mockRejectedValue(new Error('Download failed'));
      const finalJob = makeJob(baseJobData, {
        attemptsMade: 4,
        opts: { attempts: 5 },
      });

      await expect(worker.process(finalJob)).rejects.toThrow('Download failed');
      expect(mockOrderRepository.update).toHaveBeenCalledWith(
        baseJobData.orderId,
        {
          status: OrderStatus.FAILED,
          errorMessage: expect.any(String),
        },
      );
      expect(mockResendService.sendMail).toHaveBeenCalled();
    });

    it('should add to DLQ on final attempt', async () => {
      mockDownload.mockRejectedValue(new Error('Download failed'));
      mockOrderRepository.findById.mockResolvedValue({
        ...defaultOrder,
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

    it('should gracefully handle email send failure', async () => {
      mockDownload.mockRejectedValue(new Error('Download failed'));
      mockOrderRepository.findById.mockResolvedValue({
        ...defaultOrder,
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
    });

    it('should gracefully handle order lookup failure in failure handler', async () => {
      mockOrderRepository.findById
        .mockResolvedValueOnce(defaultOrder)
        .mockRejectedValueOnce(new Error('DB connection lost'));
      mockDownload.mockRejectedValue(new Error('Download failed'));
      const finalJob = makeJob(baseJobData, {
        attemptsMade: 4,
        opts: { attempts: 5 },
      });

      await expect(worker.process(finalJob)).rejects.toThrow('Download failed');
      expect(mockDeadLetterQueue.add).toHaveBeenCalled();
    });

    it('should gracefully handle order status update failure in failure handler', async () => {
      mockOrderRepository.findById.mockResolvedValue({
        ...defaultOrder,
        email: null,
        status: OrderStatus.IN_PROCESS,
      });
      mockDownload.mockRejectedValue(new Error('Download failed'));
      let updateCallCount = 0;
      mockOrderRepository.update.mockImplementation(() => {
        updateCallCount++;
        if (updateCallCount === 1) return Promise.resolve(undefined);
        return Promise.reject(new Error('DB write error'));
      });
      const finalJob = makeJob(baseJobData, {
        attemptsMade: 4,
        opts: { attempts: 5 },
      });

      await expect(worker.process(finalJob)).rejects.toThrow('Download failed');
      expect(mockDeadLetterQueue.add).toHaveBeenCalled();
    });

    it('should gracefully handle DLQ enqueue failure', async () => {
      mockOrderRepository.findById.mockResolvedValue({
        ...defaultOrder,
        email: null,
        status: OrderStatus.IN_PROCESS,
      });
      mockDownload.mockRejectedValue(new Error('Download failed'));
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
