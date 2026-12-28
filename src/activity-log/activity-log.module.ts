import { Module } from '@nestjs/common';
import { ActivityLogController } from './activity-log.controller';
import { ActivityLogService } from './activity-log.service';
import { RelationalActivityLogPersistenceModule } from './infrastructure/persistence/relational/relational-persistence.module';

const infrastructurePersistenceModule = RelationalActivityLogPersistenceModule;

@Module({
  imports: [infrastructurePersistenceModule],
  controllers: [ActivityLogController],
  providers: [ActivityLogService],
  exports: [ActivityLogService, infrastructurePersistenceModule],
})
export class ActivityLogModule {}
