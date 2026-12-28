import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsEnum, IsOptional, IsString, IsUUID } from 'class-validator';
import { FormatType } from '../domain/format-type.enum';

export class UploadFileDto {
  @ApiProperty({
    description: 'UUID of the order',
    example: 'b1a7c8e2-3f4d-11ee-be56-0242ac120002',
  })
  @IsUUID()
  orderUUID: string;

  @ApiPropertyOptional({
    description: 'Name of the Chrome extension (optional)',
    example: 'My Awesome Extension',
  })
  @IsOptional()
  @IsString()
  extensionName?: string;

  @ApiPropertyOptional({
    description:
      'Declared format type. When provided, skips auto-detection and uses this format directly.',
    enum: FormatType,
  })
  @IsOptional()
  @IsEnum(FormatType)
  formatType?: FormatType;
}
