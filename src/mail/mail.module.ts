import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { MailService } from './mail.service';
import { ResendModule } from '../resend/resend.module';

@Module({
  imports: [ConfigModule, ResendModule],
  providers: [MailService],
  exports: [MailService],
})
export class MailModule {}
