import { registerAs } from '@nestjs/config';
import { IsString, IsEmail, IsOptional } from 'class-validator';
import validateConfig from '../../utils/validate-config';
import { ResendConfig } from './resend-config.type';

class EnvironmentVariablesValidator {
  @IsString()
  RESEND_API_KEY: string;

  @IsEmail()
  @IsOptional()
  RESEND_FROM_EMAIL: string;

  @IsString()
  @IsOptional()
  RESEND_FROM_NAME: string;
}

export default registerAs<ResendConfig>('resend', () => {
  validateConfig(process.env, EnvironmentVariablesValidator);

  return {
    apiKey: process.env.RESEND_API_KEY!,
    fromEmail: process.env.RESEND_FROM_EMAIL || 'noreply@localepack.app',
    fromName: process.env.RESEND_FROM_NAME || 'LocalePack',
  };
});
