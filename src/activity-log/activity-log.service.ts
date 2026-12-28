import { Injectable } from '@nestjs/common';
import { ActivityLogRepository } from './infrastructure/persistence/activity-log.repository';
import { ActivityLog, ActivityType } from './domain/activity-log';
import { User } from '../users/domain/user';
import { IPaginationOptions } from '../utils/types/pagination-options';

@Injectable()
export class ActivityLogService {
  constructor(private readonly activityLogRepository: ActivityLogRepository) {}

  async log(data: {
    userId?: User['id'] | null;
    action: ActivityType;
    ipAddress?: string;
    userAgent?: string;
    metadata?: Record<string, unknown>;
  }): Promise<ActivityLog> {
    return this.activityLogRepository.create({
      user: data.userId ? { id: data.userId } : null,
      action: data.action,
      ipAddress: data.ipAddress,
      userAgent: data.userAgent,
      metadata: data.metadata,
    });
  }

  async findByUserId(options: {
    userId: User['id'];
    paginationOptions: IPaginationOptions;
  }): Promise<ActivityLog[]> {
    return this.activityLogRepository.findByUserId(options);
  }

  async findByUserIdAndAction(options: {
    userId: User['id'];
    action: ActivityType;
    paginationOptions: IPaginationOptions;
  }): Promise<ActivityLog[]> {
    return this.activityLogRepository.findByUserIdAndAction(options);
  }

  async countByUserId(userId: User['id']): Promise<number> {
    return this.activityLogRepository.countByUserId(userId);
  }
}
