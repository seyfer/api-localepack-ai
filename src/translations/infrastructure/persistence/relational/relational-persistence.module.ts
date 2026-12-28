import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { OrderTranslationEntity } from './entities/order-translation.entity';
import { TranslationCacheEntity } from './entities/translation-cache.entity';
import { TranslationRepository } from './repositories/translation.repository';
import { TRANSLATION_REPOSITORY } from '../translation.repository';

@Module({
  imports: [
    TypeOrmModule.forFeature([OrderTranslationEntity, TranslationCacheEntity]),
  ],
  providers: [
    {
      provide: TRANSLATION_REPOSITORY,
      useClass: TranslationRepository,
    },
  ],
  exports: [TRANSLATION_REPOSITORY],
})
export class RelationalTranslationPersistenceModule {}
