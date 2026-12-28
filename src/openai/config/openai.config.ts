import { registerAs } from '@nestjs/config';
import { IsInt, IsOptional, IsString, Min } from 'class-validator';
import validateConfig from '../../utils/validate-config';
import { OpenAIConfig } from './openai-config.type';
import { DEFAULT_MODEL } from '../../orders/constants/pricing.constants';

class EnvironmentVariablesValidator {
  @IsString()
  OPENAI_API_KEY: string;

  @IsString()
  @IsOptional()
  OPENAI_MODEL: string;

  @IsInt()
  @Min(1)
  @IsOptional()
  OPENAI_MAX_RETRIES: number;

  @IsInt()
  @Min(100)
  @IsOptional()
  OPENAI_RETRY_DELAY: number;
}

export default registerAs<OpenAIConfig>('openai', () => {
  validateConfig(process.env, EnvironmentVariablesValidator);

  return {
    apiKey: process.env.OPENAI_API_KEY!,
    model: process.env.OPENAI_MODEL || DEFAULT_MODEL,
    maxRetries: process.env.OPENAI_MAX_RETRIES
      ? parseInt(process.env.OPENAI_MAX_RETRIES, 10)
      : 3,
    retryDelay: process.env.OPENAI_RETRY_DELAY
      ? parseInt(process.env.OPENAI_RETRY_DELAY, 10)
      : 1000,
  };
});
