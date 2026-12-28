import {
  Controller,
  Post,
  Headers,
  Req,
  HttpCode,
  HttpStatus,
  BadRequestException,
  Logger,
  RawBodyRequest,
} from '@nestjs/common';
import { ApiTags, ApiExcludeEndpoint } from '@nestjs/swagger';
import { SkipThrottle } from '@nestjs/throttler';
import { Request } from 'express';
import { StripeService } from './stripe.service';

@ApiTags('Stripe')
@SkipThrottle()
@Controller({
  path: 'stripe',
  version: '1',
})
export class StripeController {
  private readonly logger = new Logger(StripeController.name);

  constructor(private readonly stripeService: StripeService) {}

  @Post('webhook')
  @HttpCode(HttpStatus.OK)
  @ApiExcludeEndpoint()
  async handleWebhook(
    @Headers('stripe-signature') signature: string,
    @Req() request: RawBodyRequest<Request>,
  ): Promise<{ received: boolean }> {
    if (!signature) {
      throw new BadRequestException('MISSING_STRIPE_SIGNATURE');
    }

    const rawBody = request.rawBody;
    if (!rawBody) {
      throw new BadRequestException('MISSING_RAW_BODY');
    }

    try {
      const event = this.stripeService.constructEvent(rawBody, signature);
      await this.stripeService.handleWebhookEvent(event);
      return { received: true };
    } catch (err) {
      this.logger.error(`Webhook error: ${err.message}`);
      throw new BadRequestException('WEBHOOK_PROCESSING_FAILED');
    }
  }
}
