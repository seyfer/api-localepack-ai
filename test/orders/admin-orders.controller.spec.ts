import { beforeEach, describe, it, expect, vi } from 'vitest';
import { Test, TestingModule } from '@nestjs/testing';
import { ConfigService } from '@nestjs/config';
import { AdminOrdersController } from '../../src/orders/admin-orders.controller';
import { AdminOrdersService } from '../../src/orders/services/admin-orders.service';
import { StripeService } from '../../src/stripe/stripe.service';

describe('AdminOrdersController', () => {
  let controller: AdminOrdersController;

  const mockAdminOrdersService = {
    retryFailedOrder: vi.fn(),
    reprocessOrder: vi.fn(),
    retryOrderLanguage: vi.fn(),
    resetOrder: vi.fn(),
    cancelOrder: vi.fn(),
  };

  const mockStripeService = {
    adminConfirmPayment: vi.fn(),
    adminRefundOrder: vi.fn(),
  };

  const mockConfigService = {
    get: vi.fn(),
    getOrThrow: vi.fn(),
  };

  beforeEach(async () => {
    vi.clearAllMocks();

    const module: TestingModule = await Test.createTestingModule({
      controllers: [AdminOrdersController],
      providers: [
        { provide: AdminOrdersService, useValue: mockAdminOrdersService },
        { provide: StripeService, useValue: mockStripeService },
        { provide: ConfigService, useValue: mockConfigService },
      ],
    }).compile();

    controller = module.get<AdminOrdersController>(AdminOrdersController);
  });

  it('should delegate adminRetryOrder', async () => {
    mockAdminOrdersService.retryFailedOrder.mockResolvedValue({
      success: true,
    });
    const result = await controller.adminRetryOrder('uuid');
    expect(result).toEqual({ success: true });
    expect(mockAdminOrdersService.retryFailedOrder).toHaveBeenCalledWith(
      'uuid',
    );
  });

  it('should delegate adminReprocessOrder', async () => {
    mockAdminOrdersService.reprocessOrder.mockResolvedValue({ success: true });
    const result = await controller.adminReprocessOrder('uuid');
    expect(result).toEqual({ success: true });
    expect(mockAdminOrdersService.reprocessOrder).toHaveBeenCalledWith('uuid');
  });

  it('should delegate adminRetryOrderLanguage', async () => {
    mockAdminOrdersService.retryOrderLanguage.mockResolvedValue({
      success: true,
    });
    const result = await controller.adminRetryOrderLanguage('uuid', 'am');
    expect(result).toEqual({ success: true });
    expect(mockAdminOrdersService.retryOrderLanguage).toHaveBeenCalledWith(
      'uuid',
      'am',
    );
  });

  it('should delegate adminResetOrder', async () => {
    mockAdminOrdersService.resetOrder.mockResolvedValue({ success: true });
    const result = await controller.adminResetOrder('uuid');
    expect(result).toEqual({ success: true });
    expect(mockAdminOrdersService.resetOrder).toHaveBeenCalledWith('uuid');
  });

  it('should delegate adminCancelOrder', async () => {
    mockAdminOrdersService.cancelOrder.mockResolvedValue({
      success: true,
      message: 'Order uuid has been canceled (was IN_PROCESS)',
    });
    const result = await controller.adminCancelOrder('uuid');
    expect(result).toEqual({
      success: true,
      message: 'Order uuid has been canceled (was IN_PROCESS)',
    });
    expect(mockAdminOrdersService.cancelOrder).toHaveBeenCalledWith('uuid');
  });

  it('should delegate adminConfirmPayment', async () => {
    mockStripeService.adminConfirmPayment.mockResolvedValue({
      confirmed: true,
    });
    const result = await controller.adminConfirmPayment('uuid');
    expect(result).toEqual({ confirmed: true });
    expect(mockStripeService.adminConfirmPayment).toHaveBeenCalledWith('uuid');
  });

  it('should delegate adminRefundOrder', async () => {
    mockStripeService.adminRefundOrder.mockResolvedValue({ refunded: true });
    const result = await controller.adminRefundOrder('uuid', {
      reason: 'Customer request',
    });
    expect(result).toEqual({ refunded: true });
    expect(mockStripeService.adminRefundOrder).toHaveBeenCalledWith(
      'uuid',
      'Customer request',
    );
  });
});
