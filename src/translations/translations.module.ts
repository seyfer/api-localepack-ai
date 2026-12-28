import { Module } from '@nestjs/common';
import { RelationalTranslationPersistenceModule } from './infrastructure/persistence/relational/relational-persistence.module';
import { TranslationCacheService } from './translation-cache.service';
import { OpenAIModule } from '../openai/openai.module';

@Module({
  imports: [RelationalTranslationPersistenceModule, OpenAIModule],
  controllers: [],
  providers: [TranslationCacheService],
  exports: [RelationalTranslationPersistenceModule, TranslationCacheService],
})
export class TranslationsModule {}
