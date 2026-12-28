import { Expose } from 'class-transformer';
import { ApiProperty } from '@nestjs/swagger';

const idType = Number;

/**
 * Simplified User domain model for LocalePack.
 * Only stores minimal user info for anonymous checkout flow.
 */
export class User {
  @ApiProperty({
    type: idType,
  })
  id: number | string;

  @ApiProperty({
    type: String,
    example: 'john.doe@example.com',
  })
  @Expose({ groups: ['me', 'admin'] })
  email: string;

  @ApiProperty({
    type: String,
    example: 'cus_xxx',
    nullable: true,
  })
  @Expose({ groups: ['me', 'admin'] })
  stripeCustomerId?: string | null;

  @ApiProperty()
  createdAt: Date;

  @ApiProperty()
  updatedAt: Date;

  @ApiProperty()
  deletedAt: Date;
}
