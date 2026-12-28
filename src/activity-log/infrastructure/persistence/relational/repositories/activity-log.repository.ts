import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { ActivityLogEntity } from '../entities/activity-log.entity';
import { ActivityLogRepository } from '../../activity-log.repository';
import { ActivityLog, ActivityType } from '../../../../domain/activity-log';
import { ActivityLogMapper } from '../mappers/activity-log.mapper';
import { User } from '../../../../../users/domain/user';
import { IPaginationOptions } from '../../../../../utils/types/pagination-options';

@Injectable()
export class ActivityLogRelationalRepository implements ActivityLogRepository {
  constructor(
    @InjectRepository(ActivityLogEntity)
    private readonly activityLogRepository: Repository<ActivityLogEntity>,
  ) {}

  async create(
    data: Omit<ActivityLog, 'id' | 'createdAt' | 'user'> & {
      user?: { id: User['id'] } | null;
    },
  ): Promise<ActivityLog> {
    const persistenceModel = this.activityLogRepository.create({
      action: data.action,
      ipAddress: data.ipAddress,
      userAgent: data.userAgent,
      metadata: data.metadata,
      ...(data.user ? { user: { id: Number(data.user.id) } } : {}),
    });
    const newEntity = await this.activityLogRepository.save(persistenceModel);
    return ActivityLogMapper.toDomain(newEntity);
  }

  async findByUserId(options: {
    userId: User['id'];
    paginationOptions: IPaginationOptions;
  }): Promise<ActivityLog[]> {
    const entities = await this.activityLogRepository.find({
      where: {
        user: { id: Number(options.userId) },
      },
      skip:
        (options.paginationOptions.page - 1) * options.paginationOptions.limit,
      take: options.paginationOptions.limit,
      order: {
        createdAt: 'DESC',
      },
    });
    return entities.map((entity) => ActivityLogMapper.toDomain(entity));
  }

  async findByUserIdAndAction(options: {
    userId: User['id'];
    action: ActivityType;
    paginationOptions: IPaginationOptions;
  }): Promise<ActivityLog[]> {
    const entities = await this.activityLogRepository.find({
      where: {
        user: { id: Number(options.userId) },
        action: options.action,
      },
      skip:
        (options.paginationOptions.page - 1) * options.paginationOptions.limit,
      take: options.paginationOptions.limit,
      order: {
        createdAt: 'DESC',
      },
    });
    return entities.map((entity) => ActivityLogMapper.toDomain(entity));
  }

  async countByUserId(userId: User['id']): Promise<number> {
    return this.activityLogRepository.count({
      where: {
        user: { id: Number(userId) },
      },
    });
  }
}
