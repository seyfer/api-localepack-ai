import { beforeEach, describe, it, expect, vi } from 'vitest';
import { Test, TestingModule } from '@nestjs/testing';
import { ORDER_REPOSITORY } from '../../../src/orders/infrastructure/persistence/order.repository';
import { AbandonedCartService } from '../../../src/orders/services/abandoned-cart.service';
import { MailService } from '../../../src/mail/mail.service';

describe('AbandonedCartService', () => {
  let service: AbandonedCartService;
  let mockOrderRepository: {
    findAbandonedOrders: ReturnType<typeof vi.fn>;
    update: ReturnType<typeof vi.fn>;
  };
  let mockMailService: { abandonedCartReminder: ReturnType<typeof vi.fn> };

  beforeEach(async () => {
    vi.clearAllMocks();

    mockOrderRepository = {
      findAbandonedOrders: vi.fn().mockResolvedValue([]),
      update: vi.fn().mockResolvedValue(undefined),
    };
    mockMailService = {
      abandonedCartReminder: vi.fn().mockResolvedValue(undefined),
    };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        AbandonedCartService,
        { provide: ORDER_REPOSITORY, useValue: mockOrderRepository },
        { provide: MailService, useValue: mockMailService },
      ],
    }).compile();

    module.useLogger(false);
    service = module.get<AbandonedCartService>(AbandonedCartService);
  });

  describe('should be defined', () => {
    it('should be defined', () => {
      expect(service).toBeDefined();
    });
  });

  describe('checkAbandonedCarts', () => {
    it('should query orders abandoned more than 24 hours ago', async () => {
      await service.checkAbandonedCarts();

      expect(mockOrderRepository.findAbandonedOrders).toHaveBeenCalledTimes(1);
      const cutoff = mockOrderRepository.findAbandonedOrders.mock.calls[0][0];
      const now = new Date();
      const expectedCutoff = new Date();
      expectedCutoff.setHours(expectedCutoff.getHours() - 24);
      expect(cutoff.getTime()).toBeLessThanOrEqual(now.getTime());
      expect(
        Math.abs(cutoff.getTime() - expectedCutoff.getTime()),
      ).toBeLessThan(60000);
    });

    it('should send reminder email for each abandoned order with email', async () => {
      mockOrderRepository.findAbandonedOrders.mockResolvedValue([
        {
          id: 1,
          uuid: 'ord-1',
          email: 'a@test.com',
          targetLanguages: ['de'],
          totalPrice: '29.99',
        },
        {
          id: 2,
          uuid: 'ord-2',
          email: 'b@test.com',
          targetLanguages: ['de', 'fr'],
          totalPrice: '59.98',
        },
      ]);

      await service.checkAbandonedCarts();

      expect(mockMailService.abandonedCartReminder).toHaveBeenCalledTimes(2);
      expect(mockMailService.abandonedCartReminder).toHaveBeenCalledWith({
        to: 'a@test.com',
        data: {
          orderUUID: 'ord-1',
          languageCount: 1,
          totalPrice: '29.99',
        },
      });
      expect(mockMailService.abandonedCartReminder).toHaveBeenCalledWith({
        to: 'b@test.com',
        data: {
          orderUUID: 'ord-2',
          languageCount: 2,
          totalPrice: '59.98',
        },
      });
    });

    it('should mark order as abandonedCartReminderSent after sending', async () => {
      mockOrderRepository.findAbandonedOrders.mockResolvedValue([
        {
          id: 10,
          uuid: 'ord-1',
          email: 'u@test.com',
          targetLanguages: [],
          totalPrice: '10.00',
        },
      ]);

      await service.checkAbandonedCarts();

      expect(mockOrderRepository.update).toHaveBeenCalledWith(10, {
        abandonedCartReminderSent: true,
      });
    });

    it('should skip orders without email', async () => {
      mockOrderRepository.findAbandonedOrders.mockResolvedValue([
        {
          id: 1,
          uuid: 'ord-1',
          email: null,
          targetLanguages: [],
          totalPrice: null,
        },
      ]);

      await service.checkAbandonedCarts();

      expect(mockMailService.abandonedCartReminder).not.toHaveBeenCalled();
      expect(mockOrderRepository.update).not.toHaveBeenCalled();
    });

    it('should continue processing remaining orders when one fails', async () => {
      mockOrderRepository.findAbandonedOrders.mockResolvedValue([
        {
          id: 1,
          uuid: 'ord-1',
          email: 'a@test.com',
          targetLanguages: [],
          totalPrice: null,
        },
        {
          id: 2,
          uuid: 'ord-2',
          email: 'b@test.com',
          targetLanguages: [],
          totalPrice: null,
        },
      ]);
      mockMailService.abandonedCartReminder
        .mockRejectedValueOnce(new Error('SMTP error'))
        .mockResolvedValueOnce(undefined);

      await service.checkAbandonedCarts();

      expect(mockMailService.abandonedCartReminder).toHaveBeenCalledTimes(2);
      expect(mockOrderRepository.update).toHaveBeenCalledTimes(1);
      expect(mockOrderRepository.update).toHaveBeenCalledWith(2, {
        abandonedCartReminderSent: true,
      });
    });

    it('should pass correct data to abandonedCartReminder', async () => {
      mockOrderRepository.findAbandonedOrders.mockResolvedValue([
        {
          id: 1,
          uuid: 'ord-uuid',
          email: 'u@test.com',
          targetLanguages: ['de'],
          totalPrice: '19.99',
        },
      ]);

      await service.checkAbandonedCarts();

      expect(mockMailService.abandonedCartReminder).toHaveBeenCalledWith({
        to: 'u@test.com',
        data: {
          orderUUID: 'ord-uuid',
          languageCount: 1,
          totalPrice: '19.99',
        },
      });
    });

    it('should handle empty abandoned orders list', async () => {
      mockOrderRepository.findAbandonedOrders.mockResolvedValue([]);

      await expect(service.checkAbandonedCarts()).resolves.not.toThrow();
      expect(mockMailService.abandonedCartReminder).not.toHaveBeenCalled();
    });

    it('should use fallback languageCount of 51 when targetLanguages is null', async () => {
      mockOrderRepository.findAbandonedOrders.mockResolvedValue([
        {
          id: 1,
          uuid: 'ord-1',
          email: 'u@test.com',
          targetLanguages: null,
          totalPrice: '50.00',
        },
      ]);

      await service.checkAbandonedCarts();

      expect(mockMailService.abandonedCartReminder).toHaveBeenCalledWith({
        to: 'u@test.com',
        data: {
          orderUUID: 'ord-1',
          languageCount: 51,
          totalPrice: '50.00',
        },
      });
    });

    it('should use fallback totalPrice of "50.00" when totalPrice is null', async () => {
      mockOrderRepository.findAbandonedOrders.mockResolvedValue([
        {
          id: 1,
          uuid: 'ord-1',
          email: 'u@test.com',
          targetLanguages: ['de'],
          totalPrice: null,
        },
      ]);

      await service.checkAbandonedCarts();

      expect(mockMailService.abandonedCartReminder).toHaveBeenCalledWith({
        to: 'u@test.com',
        data: {
          orderUUID: 'ord-1',
          languageCount: 1,
          totalPrice: '50.00',
        },
      });
    });
  });
});
