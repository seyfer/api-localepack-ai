import { beforeEach, describe, it, expect, vi } from 'vitest';
import { Test, TestingModule } from '@nestjs/testing';
import {
  DEFAULT_QUEUE,
  FILE_PROCESSING_QUEUE,
  TRANSLATION_SCHEDULER_QUEUE,
  TRANSLATION_QUEUE,
  ZIP_GENERATION_QUEUE,
  DEAD_LETTER_QUEUE,
} from '../../src/queue/queue.constants';
import { QueueService } from '../../src/queue/queue.service';

describe('QueueService', () => {
  let service: QueueService;
  let mockDefaultQueue: {
    add: ReturnType<typeof vi.fn>;
    close: ReturnType<typeof vi.fn>;
    getJob: ReturnType<typeof vi.fn>;
  };
  let mockFileProcessingQueue: {
    add: ReturnType<typeof vi.fn>;
    close: ReturnType<typeof vi.fn>;
    getJob: ReturnType<typeof vi.fn>;
  };
  let mockTranslationSchedulerQueue: {
    add: ReturnType<typeof vi.fn>;
    close: ReturnType<typeof vi.fn>;
    getJob: ReturnType<typeof vi.fn>;
  };
  let mockTranslationQueue: {
    add: ReturnType<typeof vi.fn>;
    close: ReturnType<typeof vi.fn>;
    getJob: ReturnType<typeof vi.fn>;
  };
  let mockZipGenerationQueue: {
    add: ReturnType<typeof vi.fn>;
    close: ReturnType<typeof vi.fn>;
    getJob: ReturnType<typeof vi.fn>;
  };
  let mockDeadLetterQueue: {
    add: ReturnType<typeof vi.fn>;
    close: ReturnType<typeof vi.fn>;
    getJob: ReturnType<typeof vi.fn>;
  };

  beforeEach(async () => {
    vi.clearAllMocks();

    mockDefaultQueue = {
      add: vi.fn().mockResolvedValue(undefined),
      close: vi.fn().mockResolvedValue(undefined),
      getJob: vi.fn().mockResolvedValue(null),
    };
    mockFileProcessingQueue = {
      add: vi.fn().mockResolvedValue(undefined),
      close: vi.fn().mockResolvedValue(undefined),
      getJob: vi.fn().mockResolvedValue(null),
    };
    mockTranslationSchedulerQueue = {
      add: vi.fn().mockResolvedValue(undefined),
      close: vi.fn().mockResolvedValue(undefined),
      getJob: vi.fn().mockResolvedValue(null),
    };
    mockTranslationQueue = {
      add: vi.fn().mockResolvedValue(undefined),
      close: vi.fn().mockResolvedValue(undefined),
      getJob: vi.fn().mockResolvedValue(null),
    };
    mockZipGenerationQueue = {
      add: vi.fn().mockResolvedValue(undefined),
      close: vi.fn().mockResolvedValue(undefined),
      getJob: vi.fn().mockResolvedValue(null),
    };
    mockDeadLetterQueue = {
      add: vi.fn().mockResolvedValue(undefined),
      close: vi.fn().mockResolvedValue(undefined),
      getJob: vi.fn().mockResolvedValue(null),
    };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        QueueService,
        { provide: DEFAULT_QUEUE, useValue: mockDefaultQueue },
        { provide: FILE_PROCESSING_QUEUE, useValue: mockFileProcessingQueue },
        {
          provide: TRANSLATION_SCHEDULER_QUEUE,
          useValue: mockTranslationSchedulerQueue,
        },
        { provide: TRANSLATION_QUEUE, useValue: mockTranslationQueue },
        { provide: ZIP_GENERATION_QUEUE, useValue: mockZipGenerationQueue },
        { provide: DEAD_LETTER_QUEUE, useValue: mockDeadLetterQueue },
      ],
    }).compile();

    module.useLogger(false);
    service = module.get<QueueService>(QueueService);
  });

  describe('should be defined', () => {
    it('should be defined', () => {
      expect(service).toBeDefined();
    });
  });

  describe('addJob', () => {
    it('should route job to correct queue by name', async () => {
      await service.addJob(TRANSLATION_QUEUE, {
        orderId: 1,
        orderUUID: 'ord-1',
      });

      expect(mockTranslationQueue.add).toHaveBeenCalled();
      expect(mockDefaultQueue.add).not.toHaveBeenCalled();
    });

    it('should fallback to defaultQueue for unknown queue name', async () => {
      await service.addJob('unknown-queue', { data: 1 });

      expect(mockDefaultQueue.add).toHaveBeenCalledWith(
        'unknown-queue',
        { data: 1 },
        undefined,
      );
    });

    it('should pass data and options to queue.add', async () => {
      await service.addJob(
        FILE_PROCESSING_QUEUE,
        { orderId: 5, filePath: '/path' },
        { attempts: 3 },
      );

      expect(mockFileProcessingQueue.add).toHaveBeenCalledWith(
        FILE_PROCESSING_QUEUE,
        { orderId: 5, filePath: '/path' },
        { attempts: 3 },
      );
    });

    it('should use queueName as default jobName', async () => {
      await service.addJob(ZIP_GENERATION_QUEUE, { orderId: 1 });

      expect(mockZipGenerationQueue.add).toHaveBeenCalledWith(
        ZIP_GENERATION_QUEUE,
        { orderId: 1 },
        undefined,
      );
    });

    it('should use custom jobName when provided', async () => {
      await service.addJob(
        TRANSLATION_SCHEDULER_QUEUE,
        { orderId: 1, orderUUID: 'ord-1' },
        undefined,
        'custom-job-name',
      );

      expect(mockTranslationSchedulerQueue.add).toHaveBeenCalledWith(
        'custom-job-name',
        { orderId: 1, orderUUID: 'ord-1' },
        undefined,
      );
    });
  });

  describe('removeJob', () => {
    it('should remove an existing job from the correct queue', async () => {
      const mockJob = { remove: vi.fn().mockResolvedValue(undefined) };
      mockZipGenerationQueue.getJob.mockResolvedValue(mockJob);

      await service.removeJob(ZIP_GENERATION_QUEUE, 'zip-ord-1');

      expect(mockZipGenerationQueue.getJob).toHaveBeenCalledWith('zip-ord-1');
      expect(mockJob.remove).toHaveBeenCalled();
    });

    it('should be a no-op when job does not exist', async () => {
      mockZipGenerationQueue.getJob.mockResolvedValue(null);

      await service.removeJob(ZIP_GENERATION_QUEUE, 'zip-nonexistent');

      expect(mockZipGenerationQueue.getJob).toHaveBeenCalledWith(
        'zip-nonexistent',
      );
      // No error thrown, no remove called
    });

    it('should fallback to defaultQueue for unknown queue name', async () => {
      const mockJob = { remove: vi.fn().mockResolvedValue(undefined) };
      mockDefaultQueue.getJob.mockResolvedValue(mockJob);

      await service.removeJob('unknown-queue', 'job-123');

      expect(mockDefaultQueue.getJob).toHaveBeenCalledWith('job-123');
      expect(mockJob.remove).toHaveBeenCalled();
    });

    it('should route to translation queue when specified', async () => {
      mockTranslationQueue.getJob.mockResolvedValue(null);

      await service.removeJob(TRANSLATION_QUEUE, 'trans-1');

      expect(mockTranslationQueue.getJob).toHaveBeenCalledWith('trans-1');
      expect(mockDefaultQueue.getJob).not.toHaveBeenCalled();
    });
  });

  describe('onModuleDestroy', () => {
    it('should close all 6 queues', async () => {
      await service.onModuleDestroy();

      expect(mockDefaultQueue.close).toHaveBeenCalled();
      expect(mockFileProcessingQueue.close).toHaveBeenCalled();
      expect(mockTranslationSchedulerQueue.close).toHaveBeenCalled();
      expect(mockTranslationQueue.close).toHaveBeenCalled();
      expect(mockZipGenerationQueue.close).toHaveBeenCalled();
      expect(mockDeadLetterQueue.close).toHaveBeenCalled();
    });

    it('should close queues in parallel', async () => {
      const closeOrder: string[] = [];
      mockDefaultQueue.close.mockImplementation(() => {
        closeOrder.push('default');
        return Promise.resolve();
      });
      mockFileProcessingQueue.close.mockImplementation(() => {
        closeOrder.push('file');
        return Promise.resolve();
      });
      mockTranslationSchedulerQueue.close.mockImplementation(() => {
        closeOrder.push('scheduler');
        return Promise.resolve();
      });
      mockTranslationQueue.close.mockImplementation(() => {
        closeOrder.push('translation');
        return Promise.resolve();
      });
      mockZipGenerationQueue.close.mockImplementation(() => {
        closeOrder.push('zip');
        return Promise.resolve();
      });
      mockDeadLetterQueue.close.mockImplementation(() => {
        closeOrder.push('dlq');
        return Promise.resolve();
      });

      await service.onModuleDestroy();

      expect(closeOrder.length).toBe(6);
    });
  });
});
