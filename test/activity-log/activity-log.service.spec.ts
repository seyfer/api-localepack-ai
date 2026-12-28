import { beforeEach, describe, it, expect, vi } from 'vitest';
import { Test, TestingModule } from '@nestjs/testing';
import { ActivityLogService } from '../../src/activity-log/activity-log.service';
import { ActivityLogRepository } from '../../src/activity-log/infrastructure/persistence/activity-log.repository';
import { ActivityType } from '../../src/activity-log/domain/activity-log';

describe('ActivityLogService', () => {
  let service: ActivityLogService;
  let mockActivityLogRepository: {
    create: ReturnType<typeof vi.fn>;
    findByUserId: ReturnType<typeof vi.fn>;
    findByUserIdAndAction: ReturnType<typeof vi.fn>;
    countByUserId: ReturnType<typeof vi.fn>;
  };

  beforeEach(async () => {
    vi.clearAllMocks();

    mockActivityLogRepository = {
      create: vi.fn().mockResolvedValue({ id: 1 }),
      findByUserId: vi.fn(),
      findByUserIdAndAction: vi.fn(),
      countByUserId: vi.fn(),
    };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        ActivityLogService,
        { provide: ActivityLogRepository, useValue: mockActivityLogRepository },
      ],
    }).compile();

    module.useLogger(false);
    service = module.get<ActivityLogService>(ActivityLogService);
  });

  describe('should be defined', () => {
    it('should be defined', () => {
      expect(service).toBeDefined();
    });
  });

  describe('log', () => {
    it('should create activity log entry with userId', async () => {
      await service.log({
        userId: 42,
        action: ActivityType.ORDER_CREATED,
      });

      expect(mockActivityLogRepository.create).toHaveBeenCalledWith({
        user: { id: 42 },
        action: ActivityType.ORDER_CREATED,
        ipAddress: undefined,
        userAgent: undefined,
        metadata: undefined,
      });
    });

    it('should create activity log entry with null user when userId is null', async () => {
      await service.log({
        userId: null,
        action: ActivityType.CHECKOUT_STARTED,
      });

      expect(mockActivityLogRepository.create).toHaveBeenCalledWith({
        user: null,
        action: ActivityType.CHECKOUT_STARTED,
        ipAddress: undefined,
        userAgent: undefined,
        metadata: undefined,
      });
    });

    it('should pass ipAddress, userAgent, metadata to repository', async () => {
      await service.log({
        userId: 1,
        action: ActivityType.PAYMENT_COMPLETED,
        ipAddress: '127.0.0.1',
        userAgent: 'Mozilla/5.0',
        metadata: { orderUUID: 'ord-1' },
      });

      expect(mockActivityLogRepository.create).toHaveBeenCalledWith({
        user: { id: 1 },
        action: ActivityType.PAYMENT_COMPLETED,
        ipAddress: '127.0.0.1',
        userAgent: 'Mozilla/5.0',
        metadata: { orderUUID: 'ord-1' },
      });
    });

    it('should delegate create to repository with correct shape', async () => {
      mockActivityLogRepository.create.mockResolvedValue({
        id: 99,
        action: ActivityType.TRANSLATION_COMPLETED,
      });

      const result = await service.log({
        userId: 10,
        action: ActivityType.TRANSLATION_COMPLETED,
        metadata: { totalTranslated: 5 },
      });

      expect(result.id).toBe(99);
      expect(mockActivityLogRepository.create).toHaveBeenCalledWith({
        user: { id: 10 },
        action: ActivityType.TRANSLATION_COMPLETED,
        ipAddress: undefined,
        userAgent: undefined,
        metadata: { totalTranslated: 5 },
      });
    });
  });

  describe('findByUserId', () => {
    it('should delegate to repository', async () => {
      mockActivityLogRepository.findByUserId.mockResolvedValue([]);

      await service.findByUserId({
        userId: 1,
        paginationOptions: { page: 1, limit: 10 },
      });

      expect(mockActivityLogRepository.findByUserId).toHaveBeenCalledWith({
        userId: 1,
        paginationOptions: { page: 1, limit: 10 },
      });
    });
  });

  describe('findByUserIdAndAction', () => {
    it('should delegate to repository', async () => {
      mockActivityLogRepository.findByUserIdAndAction.mockResolvedValue([]);

      await service.findByUserIdAndAction({
        userId: 1,
        action: ActivityType.PAYMENT_COMPLETED,
        paginationOptions: { page: 1, limit: 10 },
      });

      expect(
        mockActivityLogRepository.findByUserIdAndAction,
      ).toHaveBeenCalledWith({
        userId: 1,
        action: ActivityType.PAYMENT_COMPLETED,
        paginationOptions: { page: 1, limit: 10 },
      });
    });
  });

  describe('countByUserId', () => {
    it('should delegate to repository', async () => {
      mockActivityLogRepository.countByUserId.mockResolvedValue(5);

      const result = await service.countByUserId(1);

      expect(mockActivityLogRepository.countByUserId).toHaveBeenCalledWith(1);
      expect(result).toBe(5);
    });
  });
});
