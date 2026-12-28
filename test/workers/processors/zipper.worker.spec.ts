import { beforeEach, describe, it, expect, vi } from 'vitest';
import { Test, TestingModule } from '@nestjs/testing';
import { getQueueToken } from '@nestjs/bullmq';
import { ORDER_REPOSITORY } from '../../../src/orders/infrastructure/persistence/order.repository';
import { ZipService } from '../../../src/zip/zip.service';
import { ResendService } from '../../../src/resend/resend.service';
import { ActivityLogService } from '../../../src/activity-log/activity-log.service';
import { ZipperWorker } from '../../../src/workers/processors/zipper.worker';
import { DEAD_LETTER_QUEUE } from '../../../src/queue/queue.constants';
import { OrderStatus } from '../../../src/orders/domain/order-status.enum';
import { ActivityType } from '../../../src/activity-log/domain/activity-log';

import { OutputStructure } from '../../../src/orders/domain/output-structure.enum';
import { FormatType } from '../../../src/orders/domain/format-type.enum';
import { FileFormat } from '../../../src/orders/domain/file-format.enum';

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

describe('ZipperWorker', () => {
  let worker: ZipperWorker;
  let mockOrderRepository: {
    findById: ReturnType<typeof vi.fn>;
    update: ReturnType<typeof vi.fn>;
  };
  let mockZipService: { generateZip: ReturnType<typeof vi.fn> };
  let mockResendService: { sendMail: ReturnType<typeof vi.fn> };
  let mockDeadLetterQueue: { add: ReturnType<typeof vi.fn> };
  let mockActivityLogService: { log: ReturnType<typeof vi.fn> };

  const baseJobData = { orderUUID: 'ord-uuid-1', orderId: 1 };
  const defaultOrder = {
    id: 1,
    uuid: 'ord-uuid-1',
    targetLanguages: ['de', 'fr'],
    sourceLanguage: 'en',
    email: 'u@test.com',
    userId: null,
  };
  const defaultZipResult = {
    zipPath: '/zips/test.zip',
    fileSize: 1024,
    languages: ['de', 'fr'],
  };

  beforeEach(async () => {
    vi.clearAllMocks();

    mockOrderRepository = {
      findById: vi.fn().mockResolvedValue(defaultOrder),
      update: vi.fn().mockResolvedValue(undefined),
    };
    mockZipService = {
      generateZip: vi.fn().mockResolvedValue(defaultZipResult),
    };
    mockResendService = { sendMail: vi.fn().mockResolvedValue(undefined) };
    mockDeadLetterQueue = { add: vi.fn().mockResolvedValue(undefined) };
    mockActivityLogService = { log: vi.fn().mockResolvedValue({ id: 1 }) };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        ZipperWorker,
        { provide: ORDER_REPOSITORY, useValue: mockOrderRepository },
        { provide: ZipService, useValue: mockZipService },
        { provide: ResendService, useValue: mockResendService },
        {
          provide: getQueueToken(DEAD_LETTER_QUEUE),
          useValue: mockDeadLetterQueue,
        },
        { provide: ActivityLogService, useValue: mockActivityLogService },
      ],
    }).compile();

    module.useLogger(false);
    worker = module.get<ZipperWorker>(ZipperWorker);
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
        zipPath: '',
        fileSize: 0,
        languages: [],
        emailSent: false,
      });
      expect(mockZipService.generateZip).not.toHaveBeenCalled();
    });

    it('should skip processing when order is REFUNDED', async () => {
      mockOrderRepository.findById.mockResolvedValue({
        ...defaultOrder,
        status: OrderStatus.REFUNDED,
      });

      const job = makeJob(baseJobData);
      const result = await worker.process(job);

      expect(result).toEqual({
        zipPath: '',
        fileSize: 0,
        languages: [],
        emailSent: false,
      });
      expect(mockZipService.generateZip).not.toHaveBeenCalled();
    });
  });

  describe('process - happy path', () => {
    it('should fetch order, generate ZIP, update status to COMPLETED', async () => {
      const job = makeJob(baseJobData);
      const result = await worker.process(job);

      expect(mockZipService.generateZip).toHaveBeenCalledWith(
        baseJobData.orderUUID,
        ['de', 'fr'],
        'en',
        undefined,
        undefined,
        undefined,
        undefined,
      );
      expect(mockOrderRepository.update).toHaveBeenCalledWith(
        baseJobData.orderId,
        {
          status: OrderStatus.COMPLETED,
          isZipReady: true,
          completedAt: expect.any(Date),
        },
      );
      expect(result.zipPath).toBe(defaultZipResult.zipPath);
      expect(result.fileSize).toBe(defaultZipResult.fileSize);
    });

    it('should set isZipReady=true and completedAt on order', async () => {
      const job = makeJob(baseJobData);
      await worker.process(job);

      expect(mockOrderRepository.update).toHaveBeenCalledWith(
        baseJobData.orderId,
        expect.objectContaining({
          isZipReady: true,
          completedAt: expect.any(Date),
        }),
      );
    });

    it('should log ZIP_GENERATED activity', async () => {
      const job = makeJob(baseJobData);
      await worker.process(job);

      expect(mockActivityLogService.log).toHaveBeenCalledWith({
        userId: null,
        action: ActivityType.ZIP_GENERATED,
        metadata: {
          orderUUID: baseJobData.orderUUID,
          zipPath: defaultZipResult.zipPath,
          fileSize: defaultZipResult.fileSize,
          languages: defaultZipResult.languages,
        },
      });
    });
  });

  describe('process - order validation', () => {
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

    it('should default sourceLanguage to "en" when not set', async () => {
      mockOrderRepository.findById.mockResolvedValue({
        ...defaultOrder,
        sourceLanguage: null,
      });

      const job = makeJob(baseJobData);
      await worker.process(job);

      expect(mockZipService.generateZip).toHaveBeenCalledWith(
        baseJobData.orderUUID,
        ['de', 'fr'],
        'en',
        undefined,
        undefined,
        undefined,
        undefined,
      );
    });

    it('should pass outputStructure and formatType from order to generateZip', async () => {
      mockOrderRepository.findById.mockResolvedValue({
        ...defaultOrder,
        outputStructure: OutputStructure.SINGLE_FILE,
        formatType: FormatType.NEXT_INTL,
      });

      const job = makeJob(baseJobData);
      await worker.process(job);

      expect(mockZipService.generateZip).toHaveBeenCalledWith(
        baseJobData.orderUUID,
        ['de', 'fr'],
        'en',
        OutputStructure.SINGLE_FILE,
        FormatType.NEXT_INTL,
        undefined,
        undefined,
      );
    });

    it('should pass LOCALE_FOLDERS and CHROME format from order', async () => {
      mockOrderRepository.findById.mockResolvedValue({
        ...defaultOrder,
        outputStructure: OutputStructure.LOCALE_FOLDERS,
        formatType: FormatType.CHROME,
      });

      const job = makeJob(baseJobData);
      await worker.process(job);

      expect(mockZipService.generateZip).toHaveBeenCalledWith(
        baseJobData.orderUUID,
        ['de', 'fr'],
        'en',
        OutputStructure.LOCALE_FOLDERS,
        FormatType.CHROME,
        undefined,
        undefined,
      );
    });

    it('should pass fileFormat from order to generateZip', async () => {
      mockOrderRepository.findById.mockResolvedValue({
        ...defaultOrder,
        outputStructure: OutputStructure.SINGLE_FILE,
        formatType: FormatType.VUE_I18N,
        fileFormat: FileFormat.YAML,
      });

      const job = makeJob(baseJobData);
      await worker.process(job);

      expect(mockZipService.generateZip).toHaveBeenCalledWith(
        baseJobData.orderUUID,
        ['de', 'fr'],
        'en',
        OutputStructure.SINGLE_FILE,
        FormatType.VUE_I18N,
        undefined,
        FileFormat.YAML,
      );
    });
  });

  describe('process - completion email', () => {
    it('should send completion email when order has email', async () => {
      const job = makeJob(baseJobData);
      await worker.process(job);

      expect(mockResendService.sendMail).toHaveBeenCalledWith(
        expect.objectContaining({
          to: 'u@test.com',
          subject: 'Your LocalePack translations are ready!',
        }),
      );
    });

    it('should return emailSent=true on successful send', async () => {
      const job = makeJob(baseJobData);
      const result = await worker.process(job);

      expect(result.emailSent).toBe(true);
    });

    it('should NOT fail job when email send fails', async () => {
      mockResendService.sendMail.mockRejectedValue(new Error('SMTP error'));

      const job = makeJob(baseJobData);
      const result = await worker.process(job);

      expect(result.emailSent).toBe(false);
      expect(result.zipPath).toBe(defaultZipResult.zipPath);
    });

    it('should return emailSent=false when no email on order', async () => {
      mockOrderRepository.findById.mockResolvedValue({
        ...defaultOrder,
        email: null,
      });

      const job = makeJob(baseJobData);
      const result = await worker.process(job);

      expect(result.emailSent).toBe(false);
      expect(mockResendService.sendMail).not.toHaveBeenCalled();
    });

    it('should return emailSent=false when email send fails', async () => {
      mockResendService.sendMail.mockRejectedValue(new Error('SMTP error'));

      const job = makeJob(baseJobData);
      const result = await worker.process(job);

      expect(result.emailSent).toBe(false);
    });

    it('should log ORDER_COMPLETED_EMAIL_SENT activity on email success', async () => {
      const job = makeJob(baseJobData);
      await worker.process(job);

      const logCalls = mockActivityLogService.log.mock.calls;
      const completedEmailLog = logCalls.find(
        (c) => c[0].action === ActivityType.ORDER_COMPLETED_EMAIL_SENT,
      );
      expect(completedEmailLog).toBeDefined();
      expect(completedEmailLog![0].metadata).toMatchObject({
        orderUUID: baseJobData.orderUUID,
        email: 'u@test.com',
      });
    });

    it('should use "project locale files" in email for NEXT_INTL format', async () => {
      mockOrderRepository.findById.mockResolvedValue({
        ...defaultOrder,
        formatType: FormatType.NEXT_INTL,
      });

      const job = makeJob(baseJobData);
      await worker.process(job);

      const mailCall = mockResendService.sendMail.mock.calls[0][0];
      expect(mailCall.html).toContain('project locale files');
      expect(mailCall.html).not.toContain('Chrome extension locale files');
    });

    it('should use "Chrome extension locale files" in email for CHROME format', async () => {
      mockOrderRepository.findById.mockResolvedValue({
        ...defaultOrder,
        formatType: FormatType.CHROME,
      });

      const job = makeJob(baseJobData);
      await worker.process(job);

      const mailCall = mockResendService.sendMail.mock.calls[0][0];
      expect(mailCall.html).toContain('Chrome extension locale files');
    });

    it('should default to "Chrome extension locale files" when formatType is null', async () => {
      mockOrderRepository.findById.mockResolvedValue({
        ...defaultOrder,
        formatType: null,
      });

      const job = makeJob(baseJobData);
      await worker.process(job);

      const mailCall = mockResendService.sendMail.mock.calls[0][0];
      expect(mailCall.html).toContain('Chrome extension locale files');
    });

    it('should use "Vue.js application locale files" in email for VUE_I18N format', async () => {
      mockOrderRepository.findById.mockResolvedValue({
        ...defaultOrder,
        formatType: FormatType.VUE_I18N,
      });

      const job = makeJob(baseJobData);
      await worker.process(job);

      const mailCall = mockResendService.sendMail.mock.calls[0][0];
      expect(mailCall.html).toContain('Vue.js application locale files');
    });
  });

  describe('process - error path', () => {
    it('should log ZIP_GENERATION_FAILED activity on error', async () => {
      mockZipService.generateZip.mockRejectedValue(new Error('Zip failed'));
      const job = makeJob(baseJobData);

      await expect(worker.process(job)).rejects.toThrow('Zip failed');
      expect(mockActivityLogService.log).toHaveBeenCalledWith({
        action: ActivityType.ZIP_GENERATION_FAILED,
        metadata: {
          orderUUID: baseJobData.orderUUID,
          error: 'Zip failed',
        },
      });
    });
  });

  describe('handleJobFailure - BullMQ resilience', () => {
    it('should NOT trigger failure handling on non-final attempt', async () => {
      mockZipService.generateZip.mockRejectedValue(new Error('Zip failed'));
      const nonFinalJob = makeJob(baseJobData, {
        attemptsMade: 0,
        opts: { attempts: 5 },
      });

      await expect(worker.process(nonFinalJob)).rejects.toThrow();
      expect(mockOrderRepository.update).not.toHaveBeenCalledWith(
        baseJobData.orderId,
        expect.objectContaining({ status: OrderStatus.FAILED }),
      );
    });

    it('should mark order FAILED on final attempt', async () => {
      mockZipService.generateZip.mockRejectedValue(new Error('Zip failed'));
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
      expect(mockOrderRepository.update).toHaveBeenCalledWith(
        baseJobData.orderId,
        {
          status: OrderStatus.FAILED,
          errorMessage: 'Zip failed',
        },
      );
    });

    it('should send failure email and log ORDER_FAILED_EMAIL_SENT on final attempt', async () => {
      mockZipService.generateZip.mockRejectedValue(new Error('Zip failed'));
      mockOrderRepository.findById.mockResolvedValue({
        ...defaultOrder,
        email: 'u@test.com',
        status: OrderStatus.IN_PROCESS,
      });
      const finalJob = makeJob(baseJobData, {
        attemptsMade: 4,
        opts: { attempts: 5 },
      });

      await expect(worker.process(finalJob)).rejects.toThrow();
      expect(mockResendService.sendMail).toHaveBeenCalled();
      const failedEmailLog = mockActivityLogService.log.mock.calls.find(
        (c) => c[0].action === ActivityType.ORDER_FAILED_EMAIL_SENT,
      );
      expect(failedEmailLog).toBeDefined();
    });

    it('should add to DLQ on final attempt', async () => {
      mockZipService.generateZip.mockRejectedValue(new Error('Zip failed'));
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

    it('should handle all failure-path errors gracefully (isolated try/catch)', async () => {
      mockZipService.generateZip.mockRejectedValue(new Error('Zip failed'));
      mockOrderRepository.findById.mockResolvedValue({
        ...defaultOrder,
        email: 'u@test.com',
        status: OrderStatus.IN_PROCESS,
      });
      mockOrderRepository.update.mockRejectedValueOnce(new Error('DB error'));
      mockResendService.sendMail.mockRejectedValue(new Error('SMTP error'));
      mockDeadLetterQueue.add.mockRejectedValueOnce(new Error('Redis error'));
      const finalJob = makeJob(baseJobData, {
        attemptsMade: 4,
        opts: { attempts: 5 },
      });

      await expect(worker.process(finalJob)).rejects.toThrow('Zip failed');
    });
  });
});
