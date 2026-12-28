import { Module } from '@nestjs/common';
import { SupportController } from './support.controller';
import { SupportService } from './support.service';
import { ResendModule } from '../resend/resend.module';

@Module({
  imports: [ResendModule],
  controllers: [SupportController],
  providers: [SupportService],
})
export class SupportModule {}
