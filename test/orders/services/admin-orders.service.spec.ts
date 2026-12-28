import { beforeEach, describe, expect, it, vi } from 'vitest';
import { Test, TestingModule } from '@nestjs/testing';
import { BadRequestException, NotFoundException } from '@nestjs/common';
import { AdminOrdersService } from '../../../src/orders/services/admin-orders.service';
import { ORDER_REPOSITORY } from '../../../src/orders/infrastructure/persistence/order.repository';
import { TRANSLATION_REPOSITORY } from '../../../src/translations/infrastructure/persistence/translation.repository';
import { QueueService } from '../../../src/queue/queue.service';
import {
  TRANSLATION_SCHEDULER_QUEUE,
  ZIP_GENERATION_QUEUE,
} from '../../../src/queue/queue.constants';
import { ActivityLogService } from '../../../src/activity-log/activity-log.service';
import { OrderStatus } from '../../../src/orders/domain/order-status.enum';
import { ActivityType } from '../../../src/activity-log/domain/activity-log';

describe('AdminOrdersService', () => {
  let service: AdminOrdersService;

  const mockOrderRepository = {
    findByUuid: vi.fn(),
    update: vi.fn(),
  };

  const mockTranslationRepository = {
    deleteOrderTranslationsByOrderUUID: vi.fn(),
    deleteOrderTranslationsByOrderUUIDAndLanguage: vi.fn(),
  };

  const mockQueueService = {
    addJob: vi.fn(),
    removeJob: vi.fn(),
  };

  const mockActivityLogService = {
    log: vi.fn(),
  };

  beforeEach(async () => {
    vi.clearAllMocks();
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        AdminOrdersService,
        { provide: ORDER_REPOSITORY, useValue: mockOrderRepository },
        {
          provide: TRANSLATION_REPOSITORY,
          useValue: mockTranslationRepository,
        },
        { provide: QueueService, useValue: mockQueueService },
        { provide: ActivityLogService, useValue: mockActivityLogService },
      ],
    }).compile();

    module.useLogger(false);
    service = module.get(AdminOrdersService);
  });

  describe('retryFailedOrder', () => {
    it('should throw when order status is not FAILED', async () => {
      mockOrderRepository.findByUuid.mockResolvedValue({
        id: 1,
        status: OrderStatus.COMPLETED,
        paidAt: new Date(),
      });
      await expect(service.retryFailedOrder('ord')).rejects.toThrow(
        BadRequestException,
      );
    });

    it('should re-queue a failed paid order', async () => {
      mockOrderRepository.findByUuid.mockResolvedValue({
        id: 1,
        uuid: 'ord',
        status: OrderStatus.FAILED,
        paidAt: new Date(),
      });

      const result = await service.retryFailedOrder('ord');

      expect(result.success).toBe(true);
      expect(mockQueueService.removeJob).toHaveBeenCalledWith(
        ZIP_GENERATION_QUEUE,
        'zip-ord',
      );
      expect(mockQueueService.addJob).toHaveBeenCalledWith(
        TRANSLATION_SCHEDULER_QUEUE,
        { orderUUID: 'ord', orderId: 1 },
        expect.objectContaining({ attempts: 5 }),
      );
    });
  });

  describe('retryOrderLanguage', () => {
    it('should reject invalid language format', async () => {
      mockOrderRepository.findByUuid.mockResolvedValue({
        id: 1,
        uuid: 'ord',
        status: OrderStatus.FAILED,
        paidAt: new Date(),
        targetLanguages: ['am'],
      });
      await expect(service.retryOrderLanguage('ord', 'am-ET')).rejects.toThrow(
        'INVALID_TARGET_LANGUAGE_FORMAT',
      );
    });

    it('should re-queue only selected language', async () => {
      mockOrderRepository.findByUuid.mockResolvedValue({
        id: 1,
        uuid: 'ord',
        status: OrderStatus.FAILED,
        paidAt: new Date(),
        targetLanguages: ['am', 'de'],
      });

      const result = await service.retryOrderLanguage('ord', 'am');

      expect(result.success).toBe(true);
      expect(
        mockTranslationRepository.deleteOrderTranslationsByOrderUUIDAndLanguage,
      ).toHaveBeenCalledWith('ord', 'am');
      expect(mockQueueService.addJob).toHaveBeenCalledWith(
        TRANSLATION_SCHEDULER_QUEUE,
        expect.objectContaining({
          orderUUID: 'ord',
          orderId: 1,
          targetLanguages: ['am'],
          retryEpoch: expect.any(Number),
        }),
        expect.objectContaining({
          attempts: 5,
          removeOnComplete: true,
        }),
      );
    });
  });

  describe('reprocessOrder', () => {
    it('should allow COMPLETED orders', async () => {
      mockOrderRepository.findByUuid.mockResolvedValue({
        id: 1,
        uuid: 'ord',
        status: OrderStatus.COMPLETED,
        paidAt: new Date(),
      });
      const result = await service.reprocessOrder('ord');
      expect(result.success).toBe(true);
      expect(mockActivityLogService.log).toHaveBeenCalledWith({
        userId: null,
        action: ActivityType.ORDER_REPROCESSED,
        metadata: { orderUUID: 'ord', previousStatus: OrderStatus.COMPLETED },
      });
    });
  });

  describe('resetOrder', () => {
    it('should throw when order not found', async () => {
      mockOrderRepository.findByUuid.mockResolvedValue(null);
      await expect(service.resetOrder('none')).rejects.toThrow(
        NotFoundException,
      );
    });

    it('should throw when order has no payment record', async () => {
      mockOrderRepository.findByUuid.mockResolvedValue({
        id: 1,
        uuid: 'ord',
        status: OrderStatus.FAILED,
        paidAt: null,
      });
      await expect(service.resetOrder('ord')).rejects.toThrow(
        BadRequestException,
      );
    });

    it('should reset a paid order and re-queue for processing', async () => {
      mockOrderRepository.findByUuid.mockResolvedValue({
        id: 1,
        uuid: 'ord',
        status: OrderStatus.FAILED,
        paidAt: new Date(),
        userId: 3,
      });

      const result = await service.resetOrder('ord');

      expect(result.success).toBe(true);
      expect(result.message).toContain('ord');
      expect(result.message).toContain('FAILED');
      expect(mockOrderRepository.update).toHaveBeenCalledWith(1, {
        status: OrderStatus.IN_PROCESS,
        errorMessage: null,
        isZipReady: false,
        completedAt: null,
      });
      expect(
        mockTranslationRepository.deleteOrderTranslationsByOrderUUID,
      ).toHaveBeenCalledWith('ord');
      expect(mockQueueService.removeJob).toHaveBeenCalledWith(
        ZIP_GENERATION_QUEUE,
        'zip-ord',
      );
      expect(mockQueueService.addJob).toHaveBeenCalledWith(
        TRANSLATION_SCHEDULER_QUEUE,
        { orderUUID: 'ord', orderId: 1 },
        expect.objectContaining({ attempts: 5 }),
      );
      expect(mockActivityLogService.log).toHaveBeenCalledWith({
        userId: 3,
        action: ActivityType.ORDER_RESET,
        metadata: { orderUUID: 'ord', previousStatus: OrderStatus.FAILED },
      });
    });
  });

  describe('cancelOrder', () => {
    it('should cancel from any status and not requeue', async () => {
      mockOrderRepository.findByUuid.mockResolvedValue({
        id: 1,
        uuid: 'ord',
        status: OrderStatus.IN_PROCESS,
        userId: 5,
      });
      const result = await service.cancelOrder('ord');
      expect(result.success).toBe(true);
      expect(mockQueueService.addJob).not.toHaveBeenCalled();
      expect(mockActivityLogService.log).toHaveBeenCalledWith({
        userId: 5,
        action: ActivityType.ORDER_CANCELED,
        metadata: { orderUUID: 'ord', previousStatus: OrderStatus.IN_PROCESS },
      });
    });

    it('should throw when order not found', async () => {
      mockOrderRepository.findByUuid.mockResolvedValue(null);
      await expect(service.cancelOrder('none')).rejects.toThrow(
        NotFoundException,
      );
    });

    it('should delete translations and remove zip job on cancel', async () => {
      mockOrderRepository.findByUuid.mockResolvedValue({
        id: 2,
        uuid: 'cancel-ord',
        status: OrderStatus.COMPLETED,
        userId: null,
      });

      const result = await service.cancelOrder('cancel-ord');

      expect(result.success).toBe(true);
      expect(
        mockTranslationRepository.deleteOrderTranslationsByOrderUUID,
      ).toHaveBeenCalledWith('cancel-ord');
      expect(mockQueueService.removeJob).toHaveBeenCalledWith(
        ZIP_GENERATION_QUEUE,
        'zip-cancel-ord',
      );
      expect(mockOrderRepository.update).toHaveBeenCalledWith(2, {
        status: OrderStatus.CANCELED,
        canceledAt: expect.any(Date),
        errorMessage: null,
        isZipReady: false,
      });
    });
  });
});
