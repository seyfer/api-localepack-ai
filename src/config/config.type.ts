import { AppConfig } from './app-config.type';
import { AuthConfig } from '../auth/config/auth-config.type';
import { DatabaseConfig } from '../database/config/database-config.type';
import { FileConfig } from './file-config.type';
import { GoogleConfig } from '../auth-google/config/google-config.type';
import { ResendConfig } from '../resend/config/resend-config.type';
import { StripeConfig } from '../stripe/config/stripe-config.type';
import { QueueConfig } from '../queue/config/queue-config.type';
import { OpenAIConfig } from '../openai/config/openai-config.type';

export type AllConfigType = {
  app: AppConfig;
  auth: AuthConfig;
  database: DatabaseConfig;
  file: FileConfig;
  google: GoogleConfig;
  resend: ResendConfig;
  stripe: StripeConfig;
  queue: QueueConfig;
  openai: OpenAIConfig;
};
