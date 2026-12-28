import { ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsEmail, IsOptional, IsString } from 'class-validator';
import { lowerCaseTransformer } from '../../utils/transformers/lower-case.transformer';

/**
 * Simplified UpdateUserDto for LocalePack.
 */
export class UpdateUserDto {
  @ApiPropertyOptional({ example: 'test1@example.com', type: String })
  @Transform(lowerCaseTransformer)
  @IsOptional()
  @IsEmail()
  email?: string;

  @ApiPropertyOptional({ example: 'cus_xxx', type: String })
  @IsOptional()
  @IsString()
  stripeCustomerId?: string | null;
}
