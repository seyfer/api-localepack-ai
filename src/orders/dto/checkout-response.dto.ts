import { ApiProperty } from '@nestjs/swagger';

export class CheckoutResponseDto {
  @ApiProperty({
    description: 'Whether checkout session was created successfully',
    example: true,
  })
  success: boolean;

  @ApiProperty({
    description: 'Stripe checkout session ID',
    example: 'cs_test_a1b2c3d4e5f6g7h8i9j0',
  })
  sessionId: string;

  @ApiProperty({
    description: 'URL to redirect user to Stripe Checkout',
    example: 'https://checkout.stripe.com/c/pay/cs_test_...',
  })
  checkoutUrl: string;
}
