import { registerAs } from '@nestjs/config';

import {
  IsEnum,
  IsNumber,
  IsOptional,
  IsString,
  Min,
  ValidateIf,
} from 'class-validator';
import validateConfig from '../utils/validate-config';
import { FileDriver, FileConfig } from './file-config.type';

class EnvironmentVariablesValidator {
  @IsEnum(FileDriver)
  FILE_DRIVER: FileDriver;

  @ValidateIf((envValues) =>
    [FileDriver.S3, FileDriver.S3_PRESIGNED].includes(envValues.FILE_DRIVER),
  )
  @IsString()
  ACCESS_KEY_ID: string;

  @ValidateIf((envValues) =>
    [FileDriver.S3, FileDriver.S3_PRESIGNED].includes(envValues.FILE_DRIVER),
  )
  @IsString()
  SECRET_ACCESS_KEY: string;

  @ValidateIf((envValues) =>
    [
      FileDriver.S3,
      FileDriver.S3_PRESIGNED,
      FileDriver.SUPABASE_STORAGE,
    ].includes(envValues.FILE_DRIVER),
  )
  @IsString()
  AWS_DEFAULT_S3_BUCKET: string;

  @ValidateIf((envValues) =>
    [FileDriver.S3, FileDriver.S3_PRESIGNED].includes(envValues.FILE_DRIVER),
  )
  @IsString()
  AWS_S3_REGION: string;

  @ValidateIf(
    (envValues) => envValues.FILE_DRIVER === FileDriver.SUPABASE_STORAGE,
  )
  @IsString()
  AWS_S3_BUCKET_USER_UPLOAD: string;

  @ValidateIf(
    (envValues) => envValues.FILE_DRIVER === FileDriver.SUPABASE_STORAGE,
  )
  @IsString()
  AWS_S3_BUCKET_READY_PACK: string;

  @ValidateIf(
    (envValues) => envValues.FILE_DRIVER === FileDriver.SUPABASE_STORAGE,
  )
  @IsString()
  SUPABASE_URL: string;

  @IsOptional()
  @IsString()
  SUPABASE_ANON_KEY?: string;

  // New secret key format (sb_secret_...)
  @ValidateIf(
    (envValues) =>
      envValues.FILE_DRIVER === FileDriver.SUPABASE_STORAGE &&
      !envValues.SUPABASE_SERVICE_ROLE_KEY,
  )
  @IsString()
  SUPABASE_SECRET_KEY?: string;

  // Legacy service_role key (JWT format) - deprecated but still supported
  @ValidateIf(
    (envValues) =>
      envValues.FILE_DRIVER === FileDriver.SUPABASE_STORAGE &&
      !envValues.SUPABASE_SECRET_KEY,
  )
  @IsString()
  SUPABASE_SERVICE_ROLE_KEY?: string;

  @IsOptional()
  @IsNumber()
  @Min(1)
  SUPABASE_STORAGE_SIGNED_URL_EXPIRES_IN?: number;

  @IsOptional()
  @IsNumber()
  @Min(1)
  FILE_MAX_SIZE?: number;
}

export default registerAs<FileConfig>('file', () => {
  validateConfig(process.env, EnvironmentVariablesValidator);

  // Use new SUPABASE_SECRET_KEY if available, fallback to legacy SUPABASE_SERVICE_ROLE_KEY
  const supabaseSecretKey =
    process.env.SUPABASE_SECRET_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY;

  return {
    driver:
      (process.env.FILE_DRIVER as FileDriver | undefined) ?? FileDriver.LOCAL,
    accessKeyId: process.env.ACCESS_KEY_ID,
    secretAccessKey: process.env.SECRET_ACCESS_KEY,
    awsDefaultS3Bucket: process.env.AWS_DEFAULT_S3_BUCKET,
    awsS3Region: process.env.AWS_S3_REGION,
    awsS3BucketUserUpload: process.env.AWS_S3_BUCKET_USER_UPLOAD,
    awsS3BucketReadyPack: process.env.AWS_S3_BUCKET_READY_PACK,
    supabaseUrl: process.env.SUPABASE_URL,
    supabaseAnonKey: process.env.SUPABASE_ANON_KEY,
    supabaseSecretKey,
    // Keep legacy key for backward compatibility
    supabaseServiceRoleKey: supabaseSecretKey,
    supabaseSignedUrlExpiresIn: process.env
      .SUPABASE_STORAGE_SIGNED_URL_EXPIRES_IN
      ? Number(process.env.SUPABASE_STORAGE_SIGNED_URL_EXPIRES_IN)
      : undefined,
    maxFileSize: Number(process.env.FILE_MAX_SIZE ?? 5242880),
  };
});
