import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { OpenAIService } from './openai.service';
import openaiConfig from './config/openai.config';

@Module({
  imports: [ConfigModule.forFeature(openaiConfig)],
  providers: [OpenAIService],
  exports: [OpenAIService],
})
export class OpenAIModule {}
