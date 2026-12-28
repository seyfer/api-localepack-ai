import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsOptional, IsString } from 'class-validator';

/**
 * Simplified UpdateSubscriptionDto for LocalePack.
 * Only stripeCustomerId is needed for one-time payments.
 */
export class UpdateSubscriptionDto {
  @ApiPropertyOptional({ example: 'cus_xxx' })
  @IsOptional()
  @IsString()
  stripeCustomerId?: string;
}
