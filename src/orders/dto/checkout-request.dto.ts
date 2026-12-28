import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsString,
  IsEmail,
  IsArray,
  IsNumber,
  IsBoolean,
  IsOptional,
  IsUUID,
  IsEnum,
  ArrayMinSize,
  Min,
} from 'class-validator';
import { FormatType } from '../domain/format-type.enum';
import { OutputStructure } from '../domain/output-structure.enum';

export class CheckoutRequestDto {
  @ApiProperty({
    description: 'UUID of the order',
    example: 'b1a7c8e2-3f4d-11ee-be56-0242ac120002',
  })
  @IsString()
  @IsUUID()
  orderUUID: string;

  @ApiProperty({
    description: 'Customer email address',
    example: 'customer@example.com',
  })
  @IsEmail()
  email: string;

  @ApiProperty({
    description: 'List of target language codes',
    example: ['de', 'fr', 'es', 'pt'],
  })
  @IsArray()
  @IsString({ each: true })
  @ArrayMinSize(1)
  targetLanguages: string[];

  @ApiProperty({
    description: 'Price displayed to user (FE-calculated, validated by BE)',
    example: 29.99,
  })
  @IsNumber()
  @Min(0)
  displayPrice: number;

  @ApiProperty({
    description: 'Priority processing flag (+$10 fee)',
    example: false,
  })
  @IsBoolean()
  hasPriority: boolean;

  @ApiPropertyOptional({
    description: 'Detected format type (used for pricing and translation)',
    enum: FormatType,
  })
  @IsOptional()
  @IsEnum(FormatType)
  formatType?: FormatType;

  @ApiPropertyOptional({
    description: 'Output ZIP structure (single-file or locale-folders)',
    enum: OutputStructure,
  })
  @IsOptional()
  @IsEnum(OutputStructure)
  outputStructure?: OutputStructure;

  @ApiPropertyOptional({
    description:
      'Whether to translate/adapt the app/project name (false = keep it verbatim). Defaults to true.',
    example: true,
  })
  @IsOptional()
  @IsBoolean()
  translateExtensionName?: boolean;

  @ApiPropertyOptional({
    description: 'URL to redirect after successful payment',
    example: 'https://localepack.app/order/UUID/success',
  })
  @IsOptional()
  @IsString()
  successUrl?: string;

  @ApiPropertyOptional({
    description: 'URL to redirect if payment is cancelled',
    example: 'https://localepack.app/order/UUID/cancel',
  })
  @IsOptional()
  @IsString()
  cancelUrl?: string;
}
