import { Module } from '@nestjs/common';
import { JwtModule } from '@nestjs/jwt';
import { RelationalSessionPersistenceModule } from './infrastructure/persistence/relational/relational-persistence.module';
import { SessionService } from './session.service';
import { AnonymousSessionService } from './anonymous-session.service';
import { SessionController } from './session.controller';

const infrastructurePersistenceModule = RelationalSessionPersistenceModule;

@Module({
  imports: [infrastructurePersistenceModule, JwtModule.register({})],
  controllers: [SessionController],
  providers: [SessionService, AnonymousSessionService],
  exports: [
    SessionService,
    AnonymousSessionService,
    infrastructurePersistenceModule,
  ],
})
export class SessionModule {}
