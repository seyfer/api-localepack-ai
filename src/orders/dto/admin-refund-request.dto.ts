import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsOptional, IsString, MaxLength } from 'class-validator';

export class AdminRefundRequestDto {
  @ApiPropertyOptional({
    description: 'Reason for the refund',
    example: 'Customer requested refund',
  })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  reason?: string;
}
