import { ApiProperty } from '@nestjs/swagger';
import { User } from '../../users/domain/user';

export enum ActivityType {
  // Order lifecycle
  ORDER_CREATED = 'ORDER_CREATED',
  FILE_UPLOADED = 'FILE_UPLOADED',
  FILE_REUPLOADED = 'FILE_REUPLOADED',
  CHECKOUT_STARTED = 'CHECKOUT_STARTED',
  PAYMENT_COMPLETED = 'PAYMENT_COMPLETED',
  PAYMENT_FAILED = 'PAYMENT_FAILED',

  // Translation lifecycle
  TRANSLATION_STARTED = 'TRANSLATION_STARTED',
  TRANSLATION_COMPLETED = 'TRANSLATION_COMPLETED',
  TRANSLATION_FAILED = 'TRANSLATION_FAILED',

  // Delivery
  ZIP_GENERATED = 'ZIP_GENERATED',
  ZIP_GENERATION_FAILED = 'ZIP_GENERATION_FAILED',
  ZIP_DOWNLOADED = 'ZIP_DOWNLOADED',

  // Admin
  ORDER_RETRIED = 'ORDER_RETRIED',
  ORDER_REPROCESSED = 'ORDER_REPROCESSED',
  ORDER_RESET = 'ORDER_RESET',
  ORDER_CANCELED = 'ORDER_CANCELED',
  REFUND_ISSUED = 'REFUND_ISSUED',

  // Email
  ORDER_COMPLETED_EMAIL_SENT = 'ORDER_COMPLETED_EMAIL_SENT',
  ORDER_FAILED_EMAIL_SENT = 'ORDER_FAILED_EMAIL_SENT',
  ABANDONED_CART_EMAIL_SENT = 'ABANDONED_CART_EMAIL_SENT',
}

export class ActivityLog {
  @ApiProperty({
    type: Number,
  })
  id: number;

  @ApiProperty({
    type: () => User,
    nullable: true,
  })
  user?: User | null;

  @ApiProperty({
    enum: ActivityType,
    example: ActivityType.ORDER_CREATED,
  })
  action: ActivityType;

  @ApiProperty({
    type: String,
    example: '192.168.1.1',
    nullable: true,
  })
  ipAddress?: string | null;

  @ApiProperty({
    type: String,
    example: 'Mozilla/5.0...',
    nullable: true,
  })
  userAgent?: string | null;

  @ApiProperty({
    type: Object,
    nullable: true,
  })
  metadata?: Record<string, unknown> | null;

  @ApiProperty()
  createdAt: Date;
}
