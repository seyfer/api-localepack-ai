import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { FormatType } from '../domain/format-type.enum';

export class FileUploadResponseDto {
  @ApiProperty()
  success: boolean;

  @ApiPropertyOptional()
  fileId?: string;

  @ApiPropertyOptional()
  fileName?: string;

  @ApiPropertyOptional()
  fileSize?: number;

  @ApiPropertyOptional()
  keyCount?: number;

  @ApiPropertyOptional()
  tokenCount?: number;

  @ApiPropertyOptional()
  pricePerLanguage?: number;

  @ApiPropertyOptional()
  baseFee?: number;

  @ApiPropertyOptional()
  detectedLanguage?: string;

  @ApiProperty()
  isValid: boolean;

  @ApiPropertyOptional()
  orderCreated?: boolean;

  @ApiPropertyOptional({ enum: FormatType })
  detectedFormat?: FormatType;

  @ApiPropertyOptional()
  hasICU?: boolean;

  @ApiPropertyOptional()
  nestingDepth?: number;

  @ApiPropertyOptional()
  hasPluralisation?: boolean;

  @ApiPropertyOptional({ type: [String] })
  errors?: string[];

  @ApiPropertyOptional({ type: [String] })
  namespaces?: string[];
}
