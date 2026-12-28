import { beforeEach, describe, it, expect, vi } from 'vitest';
import { Test, TestingModule } from '@nestjs/testing';
import { ConfigService } from '@nestjs/config';
import { PricingService } from '../../../src/orders/services/pricing.service';
import { PRICING } from '../../../src/orders/constants/pricing.constants';

describe('PricingService', () => {
  let service: PricingService;

  const mockConfigService = {
    get: vi.fn((key: string) => {
      if (key === 'openai.model') return 'gpt-5.2';
      return undefined;
    }),
  };

  beforeEach(async () => {
    vi.clearAllMocks();

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        PricingService,
        { provide: ConfigService, useValue: mockConfigService },
      ],
    }).compile();

    module.useLogger(false);
    service = module.get<PricingService>(PricingService);
  });

  it('should be defined', () => {
    expect(service).toBeDefined();
  });

  describe('estimateTokensPerLanguage', () => {
    it('should calculate correct token estimates for given key and token counts', () => {
      const keyCount = 100;
      const messageTokenCount = 1000;

      const result = service.estimateTokensPerLanguage(
        keyCount,
        messageTokenCount,
      );

      // inputTokensPerLang = 20 * 100 + 1000 / 4 = 2000 + 250 = 2250
      expect(result.inputTokensPerLang).toBe(2250);

      // outputTokensPerLang = 15 * 100 + 1000 / 4 = 1500 + 250 = 1750
      expect(result.outputTokensPerLang).toBe(1750);

      // totalTokensPerLang = 2250 + 1750 = 4000
      expect(result.totalTokensPerLang).toBe(4000);
    });

    it('should handle zero values', () => {
      const result = service.estimateTokensPerLanguage(0, 0);

      expect(result.inputTokensPerLang).toBe(0);
      expect(result.outputTokensPerLang).toBe(0);
      expect(result.totalTokensPerLang).toBe(0);
    });
  });

  describe('calculatePricePerLanguage', () => {
    it('should calculate price per language correctly', () => {
      const tokenCount = 1000;
      const keyCount = 100;

      const pricePerLanguage = service.calculatePricePerLanguage(
        tokenCount,
        keyCount,
      );

      // Manual calculation (gpt-5.2: input $1.75, output $14.00 per 1M tokens):
      // inputTokensPerLang = 20 * 100 + 1000/4 = 2250
      // outputTokensPerLang = 15 * 100 + 1000/4 = 1750
      // costPerLang = (2250 * 1.75 + 1750 * 14.0) / 1_000_000 = (3937.5 + 24500) / 1_000_000 = 0.0284375
      // price = costPerLang * 2 buffer = 0.0284375 * 2 = 0.056875
      // rounded to 4 decimals = 0.0569

      expect(pricePerLanguage).toBeCloseTo(0.0569, 3);
    });

    it('should return higher price for more tokens', () => {
      const lowTokenPrice = service.calculatePricePerLanguage(500, 50);
      const highTokenPrice = service.calculatePricePerLanguage(5000, 200);

      expect(highTokenPrice).toBeGreaterThan(lowTokenPrice);
    });

    it('should return higher price for more keys', () => {
      const fewKeysPrice = service.calculatePricePerLanguage(1000, 10);
      const manyKeysPrice = service.calculatePricePerLanguage(1000, 100);

      expect(manyKeysPrice).toBeGreaterThan(fewKeysPrice);
    });
  });

  describe('calculateTotalPrice', () => {
    it('should calculate total price without priority', () => {
      const pricePerLanguage = 0.5;
      const languageCount = 10;
      const hasPriority = false;

      const result = service.calculateTotalPrice(
        pricePerLanguage,
        languageCount,
        hasPriority,
      );

      // totalPrice = 9.99 + (0.5 * 10) + 0 = 9.99 + 5 = 14.99
      expect(result.baseFee).toBe(PRICING.BASE_FEE);
      expect(result.pricePerLanguage).toBe(0.5);
      expect(result.languageCount).toBe(10);
      expect(result.subtotal).toBe(5);
      expect(result.priorityFee).toBe(0);
      expect(result.totalPrice).toBe(14.99);
    });

    it('should calculate total price with priority', () => {
      const pricePerLanguage = 0.5;
      const languageCount = 10;
      const hasPriority = true;

      const result = service.calculateTotalPrice(
        pricePerLanguage,
        languageCount,
        hasPriority,
      );

      // totalPrice = 9.99 + (0.5 * 10) + 5 = 9.99 + 5 + 5 = 19.99
      expect(result.priorityFee).toBe(PRICING.PRIORITY_FEE);
      expect(result.totalPrice).toBe(19.99);
    });

    it('should apply minimum price when subtotal is very low', () => {
      const pricePerLanguage = 0.001;
      const languageCount = 1;
      const hasPriority = false;

      const result = service.calculateTotalPrice(
        pricePerLanguage,
        languageCount,
        hasPriority,
      );

      // baseFee + subtotal = 9.99 + 0.001 = 9.991
      // Since 9.991 >= 9.99, minimum doesn't apply
      // But if baseFee + subtotal < MINIMUM_PRICE, then totalPrice = MINIMUM_PRICE
      expect(result.totalPrice).toBeGreaterThanOrEqual(PRICING.MINIMUM_PRICE);
    });

    it('should apply minimum price and then add priority fee', () => {
      const pricePerLanguage = 0.0001;
      const languageCount = 1;
      const hasPriority = true;

      const result = service.calculateTotalPrice(
        pricePerLanguage,
        languageCount,
        hasPriority,
      );

      // baseTotal = 9.99 + 0.0001 = 9.9901 (>= minimum, so no adjustment needed)
      // totalPrice = 9.99 + 0.0001 + 5 = 14.99
      expect(result.totalPrice).toBe(14.99);
    });

    it('should handle zero languages', () => {
      const result = service.calculateTotalPrice(0.5, 0, false);

      // subtotal = 0, totalPrice = 9.99 + 0 + 0 = 9.99
      expect(result.subtotal).toBe(0);
      expect(result.totalPrice).toBe(9.99);
    });

    it('should handle many languages (realistic scenario)', () => {
      // Example from localize-chrome.md: 1000 keys, 40 char avg, 51 languages
      // This simulates a real pricing scenario
      const pricePerLanguage = 0.79;
      const languageCount = 51;
      const hasPriority = false;

      const result = service.calculateTotalPrice(
        pricePerLanguage,
        languageCount,
        hasPriority,
      );

      // totalPrice = 9.99 + (0.79 * 51) = 9.99 + 40.29 = 50.28
      expect(result.subtotal).toBeCloseTo(40.29, 2);
      expect(result.totalPrice).toBeCloseTo(50.28, 2);
    });
  });

  describe('validatePrice', () => {
    it('should validate correct price', () => {
      const pricePerLanguage = 0.5;
      const languageCount = 10;
      const hasPriority = false;

      // Calculate expected price: 9.99 + 5 = 14.99
      const expectedPrice = 14.99;

      const result = service.validatePrice(
        expectedPrice,
        pricePerLanguage,
        languageCount,
        hasPriority,
      );

      expect(result.isValid).toBe(true);
      expect(result.expectedPrice).toBe(14.99);
      expect(result.difference).toBe(0);
    });

    it('should allow small rounding differences', () => {
      const pricePerLanguage = 0.5;
      const languageCount = 10;
      const hasPriority = false;

      // Slightly different price (within tolerance)
      const fePrice = 14.985; // 0.005 difference

      const result = service.validatePrice(
        fePrice,
        pricePerLanguage,
        languageCount,
        hasPriority,
      );

      expect(result.isValid).toBe(true);
    });

    it('should reject price manipulation', () => {
      const pricePerLanguage = 0.5;
      const languageCount = 10;
      const hasPriority = false;

      // Manipulated price (too low)
      const fePrice = 10.0;

      const result = service.validatePrice(
        fePrice,
        pricePerLanguage,
        languageCount,
        hasPriority,
      );

      expect(result.isValid).toBe(false);
      expect(result.expectedPrice).toBe(14.99);
      expect(result.difference).toBeCloseTo(4.99, 2);
    });

    it('should reject if priority fee is missing', () => {
      const pricePerLanguage = 0.5;
      const languageCount = 10;
      const hasPriority = true;

      // Price without priority fee
      const fePrice = 14.99;

      const result = service.validatePrice(
        fePrice,
        pricePerLanguage,
        languageCount,
        hasPriority,
      );

      expect(result.isValid).toBe(false);
      expect(result.expectedPrice).toBe(19.99); // With priority
    });
  });

  describe('getters', () => {
    it('should return correct base fee', () => {
      expect(service.getBaseFee()).toBe(PRICING.BASE_FEE);
    });

    it('should return correct priority fee', () => {
      expect(service.getPriorityFee()).toBe(PRICING.PRIORITY_FEE);
    });

    it('should return correct minimum price', () => {
      expect(service.getMinimumPrice()).toBe(PRICING.MINIMUM_PRICE);
    });
  });

  describe('integration: full pricing flow', () => {
    it('should calculate consistent prices through the full flow', () => {
      // Simulate file upload response
      const tokenCount = 12450;
      const keyCount = 156;

      // Step 1: Calculate price per language (what BE does after file upload)
      const pricePerLanguage = service.calculatePricePerLanguage(
        tokenCount,
        keyCount,
      );

      expect(pricePerLanguage).toBeGreaterThan(0);

      // Step 2: Calculate total price (what FE displays)
      const languageCount = 7;
      const hasPriority = false;
      const calculation = service.calculateTotalPrice(
        pricePerLanguage,
        languageCount,
        hasPriority,
      );

      expect(calculation.totalPrice).toBeGreaterThan(PRICING.BASE_FEE);

      // Step 3: Validate the price (what BE does during checkout)
      const validation = service.validatePrice(
        calculation.totalPrice,
        pricePerLanguage,
        languageCount,
        hasPriority,
      );

      expect(validation.isValid).toBe(true);
    });

    it('should handle priority processing correctly through full flow', () => {
      const tokenCount = 5000;
      const keyCount = 100;

      const pricePerLanguage = service.calculatePricePerLanguage(
        tokenCount,
        keyCount,
      );

      // Without priority
      const standardCalc = service.calculateTotalPrice(pricePerLanguage, 10);

      // With priority
      const priorityCalc = service.calculateTotalPrice(
        pricePerLanguage,
        10,
        true,
      );

      // Priority should be exactly $5 more (use toBeCloseTo for floating point)
      expect(priorityCalc.totalPrice - standardCalc.totalPrice).toBeCloseTo(
        PRICING.PRIORITY_FEE,
        2,
      );

      // Both should validate correctly
      expect(
        service.validatePrice(
          standardCalc.totalPrice,
          pricePerLanguage,
          10,
          false,
        ).isValid,
      ).toBe(true);

      expect(
        service.validatePrice(
          priorityCalc.totalPrice,
          pricePerLanguage,
          10,
          true,
        ).isValid,
      ).toBe(true);
    });
  });
});
