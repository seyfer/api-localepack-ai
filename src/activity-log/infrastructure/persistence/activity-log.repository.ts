import { ActivityLog, ActivityType } from '../../domain/activity-log';
import { User } from '../../../users/domain/user';
import { IPaginationOptions } from '../../../utils/types/pagination-options';

export abstract class ActivityLogRepository {
  abstract create(
    data: Omit<ActivityLog, 'id' | 'createdAt' | 'user'> & {
      user?: { id: User['id'] } | null;
    },
  ): Promise<ActivityLog>;

  abstract findByUserId(options: {
    userId: User['id'];
    paginationOptions: IPaginationOptions;
  }): Promise<ActivityLog[]>;

  abstract findByUserIdAndAction(options: {
    userId: User['id'];
    action: ActivityType;
    paginationOptions: IPaginationOptions;
  }): Promise<ActivityLog[]>;

  abstract countByUserId(userId: User['id']): Promise<number>;
}
