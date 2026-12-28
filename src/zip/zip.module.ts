import { Module } from '@nestjs/common';
import { ZipService } from './zip.service';
import { TranslationsModule } from '../translations/translations.module';

@Module({
  imports: [TranslationsModule],
  providers: [ZipService],
  exports: [ZipService],
})
export class ZipModule {}
