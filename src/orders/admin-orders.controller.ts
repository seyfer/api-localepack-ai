import {
  Body,
  Controller,
  HttpCode,
  HttpStatus,
  Param,
  Post,
  UseGuards,
} from '@nestjs/common';
import { ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import { AdminApiKeyGuard } from '../auth/guards/admin-api-key.guard';
import { AdminOrdersService } from './services/admin-orders.service';
import { StripeService } from '../stripe/stripe.service';
import { AdminRefundRequestDto } from './dto/admin-refund-request.dto';

@ApiTags('Orders')
@Controller({ path: 'orders', version: '1' })
export class AdminOrdersController {
  constructor(
    private readonly adminOrdersService: AdminOrdersService,
    private readonly stripeService: StripeService,
  ) {}

  @Post(':uuid/admin-retry')
  @UseGuards(AdminApiKeyGuard)
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Retry a failed order (admin)',
    description:
      'Re-queues a FAILED order for processing. Requires x-admin-api-key header.',
  })
  @ApiResponse({
    status: HttpStatus.OK,
    description: 'Order re-queued successfully',
  })
  @ApiResponse({
    status: HttpStatus.BAD_REQUEST,
    description: 'Order is not in FAILED status or has no payment',
  })
  @ApiResponse({
    status: HttpStatus.UNAUTHORIZED,
    description: 'Invalid or missing admin API key',
  })
  async adminRetryOrder(@Param('uuid') uuid: string) {
    return this.adminOrdersService.retryFailedOrder(uuid);
  }

  @Post(':uuid/admin-reprocess')
  @UseGuards(AdminApiKeyGuard)
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Reprocess an order (admin)',
    description:
      'Re-queues a FAILED or COMPLETED order for full translation and ZIP regeneration. Requires x-admin-api-key header.',
  })
  @ApiResponse({
    status: HttpStatus.OK,
    description: 'Order re-queued successfully',
  })
  @ApiResponse({
    status: HttpStatus.BAD_REQUEST,
    description: 'Order is not FAILED/COMPLETED or has no payment',
  })
  @ApiResponse({
    status: HttpStatus.UNAUTHORIZED,
    description: 'Invalid or missing admin API key',
  })
  async adminReprocessOrder(@Param('uuid') uuid: string) {
    return this.adminOrdersService.reprocessOrder(uuid);
  }

  @Post(':uuid/admin-retry-lang/:lang')
  @UseGuards(AdminApiKeyGuard)
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Retry one order language (admin)',
    description:
      'Re-queues translation only for a single target language and regenerates ZIP when done. Requires x-admin-api-key header.',
  })
  @ApiResponse({
    status: HttpStatus.OK,
    description: 'Language re-queued successfully',
  })
  @ApiResponse({
    status: HttpStatus.BAD_REQUEST,
    description:
      'Order has no payment, invalid status, or language is not in order target languages',
  })
  @ApiResponse({
    status: HttpStatus.UNAUTHORIZED,
    description: 'Invalid or missing admin API key',
  })
  async adminRetryOrderLanguage(
    @Param('uuid') uuid: string,
    @Param('lang') lang: string,
  ) {
    return this.adminOrdersService.retryOrderLanguage(uuid, lang);
  }

  @Post(':uuid/admin-reset')
  @UseGuards(AdminApiKeyGuard)
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Force-reset an order in any state (admin)',
    description:
      'Resets an order regardless of current status, clears all translations, and re-queues for processing. Requires x-admin-api-key header.',
  })
  @ApiResponse({
    status: HttpStatus.OK,
    description: 'Order reset and re-queued successfully',
  })
  @ApiResponse({
    status: HttpStatus.BAD_REQUEST,
    description: 'Order not found or has no payment',
  })
  @ApiResponse({
    status: HttpStatus.UNAUTHORIZED,
    description: 'Invalid or missing admin API key',
  })
  async adminResetOrder(@Param('uuid') uuid: string) {
    return this.adminOrdersService.resetOrder(uuid);
  }

  @Post(':uuid/admin-cancel')
  @UseGuards(AdminApiKeyGuard)
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Cancel an order in any state (admin)',
    description:
      'Cancels an order regardless of current status, clears all translations and queue jobs. Does not re-queue. Requires x-admin-api-key header.',
  })
  @ApiResponse({
    status: HttpStatus.OK,
    description: 'Order canceled successfully',
  })
  @ApiResponse({
    status: HttpStatus.BAD_REQUEST,
    description: 'Order not found',
  })
  @ApiResponse({
    status: HttpStatus.UNAUTHORIZED,
    description: 'Invalid or missing admin API key',
  })
  async adminCancelOrder(@Param('uuid') uuid: string) {
    return this.adminOrdersService.cancelOrder(uuid);
  }

  @Post(':uuid/admin-confirm-payment')
  @UseGuards(AdminApiKeyGuard)
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Confirm payment for an order (admin)',
    description:
      'Looks up the Stripe checkout session and triggers order processing. Use when the checkout.session.completed webhook was missed. Requires x-admin-api-key header.',
  })
  @ApiResponse({
    status: HttpStatus.OK,
    description: 'Payment confirmed and processing started',
  })
  @ApiResponse({
    status: HttpStatus.BAD_REQUEST,
    description:
      'Order not found, already paid, or no paid Stripe session found',
  })
  @ApiResponse({
    status: HttpStatus.UNAUTHORIZED,
    description: 'Invalid or missing admin API key',
  })
  async adminConfirmPayment(@Param('uuid') uuid: string) {
    return this.stripeService.adminConfirmPayment(uuid);
  }

  @Post(':uuid/admin-refund')
  @UseGuards(AdminApiKeyGuard)
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Refund a paid order (admin)',
    description:
      'Issues a full refund via Stripe for a paid order. Updates order status to REFUNDED and sends confirmation email. Requires x-admin-api-key header.',
  })
  @ApiResponse({
    status: HttpStatus.OK,
    description: 'Refund issued successfully',
  })
  @ApiResponse({
    status: HttpStatus.BAD_REQUEST,
    description:
      'Order not found, not paid, already refunded, or no payment intent',
  })
  @ApiResponse({
    status: HttpStatus.UNAUTHORIZED,
    description: 'Invalid or missing admin API key',
  })
  async adminRefundOrder(
    @Param('uuid') uuid: string,
    @Body() dto: AdminRefundRequestDto,
  ) {
    return this.stripeService.adminRefundOrder(uuid, dto.reason);
  }
}
