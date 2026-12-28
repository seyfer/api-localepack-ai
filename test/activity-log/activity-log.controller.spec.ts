import { beforeEach, describe, it, expect, vi } from 'vitest';
import { Test, TestingModule } from '@nestjs/testing';
import { ActivityLogController } from '../../src/activity-log/activity-log.controller';
import { ActivityLogService } from '../../src/activity-log/activity-log.service';
import { ActivityType } from '../../src/activity-log/domain/activity-log';

describe('ActivityLogController', () => {
  let controller: ActivityLogController;
  let mockActivityLogService: {
    findByUserId: ReturnType<typeof vi.fn>;
    findByUserIdAndAction: ReturnType<typeof vi.fn>;
  };

  beforeEach(async () => {
    vi.clearAllMocks();

    mockActivityLogService = {
      findByUserId: vi.fn().mockResolvedValue([]),
      findByUserIdAndAction: vi.fn().mockResolvedValue([]),
    };

    const module: TestingModule = await Test.createTestingModule({
      controllers: [ActivityLogController],
      providers: [
        { provide: ActivityLogService, useValue: mockActivityLogService },
      ],
    }).compile();

    controller = module.get<ActivityLogController>(ActivityLogController);
  });

  describe('getMyActivity', () => {
    const makeRequest = (userId: number) => ({
      user: { id: userId },
    });

    it('should call findByUserId when no action filter is provided', async () => {
      const activities = [{ id: 1, action: ActivityType.CHECKOUT_STARTED }];
      mockActivityLogService.findByUserId.mockResolvedValue(activities);

      const result = await controller.getMyActivity(makeRequest(5) as any, {});

      expect(mockActivityLogService.findByUserId).toHaveBeenCalledWith({
        userId: 5,
        paginationOptions: { page: 1, limit: 10 },
      });
      expect(
        mockActivityLogService.findByUserIdAndAction,
      ).not.toHaveBeenCalled();
      expect(result.data).toEqual(activities);
    });

    it('should call findByUserIdAndAction when action filter is provided', async () => {
      const activities = [{ id: 2, action: ActivityType.ZIP_DOWNLOADED }];
      mockActivityLogService.findByUserIdAndAction.mockResolvedValue(
        activities,
      );

      const result = await controller.getMyActivity(makeRequest(3) as any, {
        action: ActivityType.ZIP_DOWNLOADED,
      });

      expect(mockActivityLogService.findByUserIdAndAction).toHaveBeenCalledWith(
        {
          userId: 3,
          action: ActivityType.ZIP_DOWNLOADED,
          paginationOptions: { page: 1, limit: 10 },
        },
      );
      expect(mockActivityLogService.findByUserId).not.toHaveBeenCalled();
      expect(result.data).toEqual(activities);
    });

    it('should cap limit at 50', async () => {
      await controller.getMyActivity(makeRequest(1) as any, { limit: 100 });

      expect(mockActivityLogService.findByUserId).toHaveBeenCalledWith({
        userId: 1,
        paginationOptions: { page: 1, limit: 50 },
      });
    });

    it('should pass through valid page and limit', async () => {
      await controller.getMyActivity(makeRequest(1) as any, {
        page: 3,
        limit: 20,
      });

      expect(mockActivityLogService.findByUserId).toHaveBeenCalledWith({
        userId: 1,
        paginationOptions: { page: 3, limit: 20 },
      });
    });

    it('should default page to 1 and limit to 10', async () => {
      await controller.getMyActivity(makeRequest(1) as any, {});

      expect(mockActivityLogService.findByUserId).toHaveBeenCalledWith({
        userId: 1,
        paginationOptions: { page: 1, limit: 10 },
      });
    });
  });
});
