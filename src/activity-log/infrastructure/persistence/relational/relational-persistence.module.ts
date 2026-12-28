import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { ActivityLogEntity } from './entities/activity-log.entity';
import { ActivityLogRepository } from '../activity-log.repository';
import { ActivityLogRelationalRepository } from './repositories/activity-log.repository';

@Module({
  imports: [TypeOrmModule.forFeature([ActivityLogEntity])],
  providers: [
    {
      provide: ActivityLogRepository,
      useClass: ActivityLogRelationalRepository,
    },
  ],
  exports: [ActivityLogRepository],
})
export class RelationalActivityLogPersistenceModule {}
