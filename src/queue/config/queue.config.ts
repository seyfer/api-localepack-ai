import { registerAs } from '@nestjs/config';
import { IsInt, IsOptional, IsString, Min } from 'class-validator';
import validateConfig from '../../utils/validate-config';
import { QueueConfig } from './queue-config.type';

class EnvironmentVariablesValidator {
  @IsString()
  QUEUE_REDIS_URL: string;

  @IsOptional()
  @IsString()
  QUEUE_PREFIX?: string;

  @IsOptional()
  @IsString()
  QUEUE_DEFAULT_NAME?: string;

  @IsOptional()
  @IsInt()
  @Min(1)
  FILE_PROCESSOR_CONCURRENCY?: number;

  @IsOptional()
  @IsInt()
  @Min(1)
  TRANSLATION_SCHEDULER_CONCURRENCY?: number;

  @IsOptional()
  @IsInt()
  @Min(1)
  TRANSLATOR_CONCURRENCY?: number;

  @IsOptional()
  @IsInt()
  @Min(1)
  ZIPPER_CONCURRENCY?: number;

  @IsOptional()
  @IsInt()
  @Min(0)
  TRANSLATION_RATE_LIMIT_MAX?: number;

  @IsOptional()
  @IsInt()
  @Min(0)
  TRANSLATION_RATE_LIMIT_DURATION_MS?: number;
}

export default registerAs<QueueConfig>('queue', () => {
  validateConfig(process.env, EnvironmentVariablesValidator);

  return {
    redisUrl: process.env.QUEUE_REDIS_URL ?? '',
    prefix: process.env.QUEUE_PREFIX ?? 'bull',
    defaultQueueName: process.env.QUEUE_DEFAULT_NAME ?? 'default',
    fileProcessorConcurrency:
      Number.parseInt(process.env.FILE_PROCESSOR_CONCURRENCY ?? '1', 10) || 1,
    translationSchedulerConcurrency:
      Number.parseInt(
        process.env.TRANSLATION_SCHEDULER_CONCURRENCY ?? '1',
        10,
      ) || 1,
    translatorConcurrency:
      Number.parseInt(process.env.TRANSLATOR_CONCURRENCY ?? '5', 10) || 5,
    zipperConcurrency:
      Number.parseInt(process.env.ZIPPER_CONCURRENCY ?? '1', 10) || 1,
    translationRateLimitMax:
      Number.parseInt(process.env.TRANSLATION_RATE_LIMIT_MAX ?? '0', 10) || 0,
    translationRateLimitDurationMs:
      Number.parseInt(
        process.env.TRANSLATION_RATE_LIMIT_DURATION_MS ?? '0',
        10,
      ) || 0,
  };
});
