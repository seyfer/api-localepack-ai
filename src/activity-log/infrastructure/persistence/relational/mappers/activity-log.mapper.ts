import { UserMapper } from '../../../../../users/infrastructure/persistence/relational/mappers/user.mapper';
import { ActivityLog } from '../../../../domain/activity-log';
import { ActivityLogEntity } from '../entities/activity-log.entity';

export class ActivityLogMapper {
  static toDomain(raw: ActivityLogEntity): ActivityLog {
    const domainEntity = new ActivityLog();
    domainEntity.id = raw.id;
    if (raw.user) {
      domainEntity.user = UserMapper.toDomain(raw.user);
    }
    domainEntity.action = raw.action;
    domainEntity.ipAddress = raw.ipAddress;
    domainEntity.userAgent = raw.userAgent;
    domainEntity.metadata = raw.metadata;
    domainEntity.createdAt = raw.createdAt;
    return domainEntity;
  }

  static toPersistence(domainEntity: ActivityLog): ActivityLogEntity {
    const persistenceEntity = new ActivityLogEntity();
    if (domainEntity.id) {
      persistenceEntity.id = domainEntity.id;
    }
    persistenceEntity.action = domainEntity.action;
    persistenceEntity.ipAddress = domainEntity.ipAddress;
    persistenceEntity.userAgent = domainEntity.userAgent;
    persistenceEntity.metadata = domainEntity.metadata;
    return persistenceEntity;
  }
}
