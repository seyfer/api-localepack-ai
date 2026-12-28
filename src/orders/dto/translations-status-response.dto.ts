import { ApiProperty } from '@nestjs/swagger';
import { OrderStatus } from '../domain/order-status.enum';

export class TranslationLanguageStatusDto {
  @ApiProperty()
  code: string;

  @ApiProperty()
  name: string;

  @ApiProperty({ enum: ['pending', 'processing', 'completed'] })
  status: 'pending' | 'processing' | 'completed';
}

export class TranslationsStatusResponseDto {
  @ApiProperty({ enum: OrderStatus })
  orderStatus: OrderStatus;

  @ApiProperty()
  completedLanguages: number;

  @ApiProperty()
  totalLanguages: number;

  @ApiProperty({ type: [TranslationLanguageStatusDto] })
  languages: TranslationLanguageStatusDto[];

  @ApiProperty({ nullable: true })
  error: string | null;
}
