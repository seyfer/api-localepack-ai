import { beforeEach, describe, it, expect, vi } from 'vitest';
import { Test, TestingModule } from '@nestjs/testing';
import { ConfigService } from '@nestjs/config';
import { NextjsPricingService } from '../../../src/orders/services/nextjs-pricing.service';
import { PRICING } from '../../../src/orders/constants/pricing.constants';

// ICU complexity fee — mirrors the private constant in the service
const ICU_COMPLEXITY_FEE = 5.0;

describe('NextjsPricingService', () => {
  let service: NextjsPricingService;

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
        NextjsPricingService,
        { provide: ConfigService, useValue: mockConfigService },
      ],
    }).compile();

    module.useLogger(false);
    service = module.get<NextjsPricingService>(NextjsPricingService);
  });

  it('should be defined', () => {
    expect(service).toBeDefined();
  });

  // ── estimateTokensPerLanguage ───────────────────────────────────────────────

  describe('estimateTokensPerLanguage()', () => {
    it('should estimate message tokens without any length multiplier', () => {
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

    it('should produce token estimates identical to Chrome for the same input', () => {
      // Both formulas: input = 20 * keys + tokens/4, output = 15 * keys + tokens/4
      const result = service.estimateTokensPerLanguage(50, 800);

      // input = 1000 + 200 = 1200, output = 750 + 200 = 950
      expect(result.inputTokensPerLang).toBe(1200);
      expect(result.outputTokensPerLang).toBe(950);
    });

    it('should handle zero key count', () => {
      const result = service.estimateTokensPerLanguage(0, 1000);

      // inputTokensPerLang = 0 + 1000/4 = 250
      expect(result.inputTokensPerLang).toBe(250);
      // outputTokensPerLang = 0 + 1000/4 = 250
      expect(result.outputTokensPerLang).toBe(250);
      expect(result.totalTokensPerLang).toBe(500);
    });

    it('should handle zero token count', () => {
      const result = service.estimateTokensPerLanguage(100, 0);

      // inputTokensPerLang = 20 * 100 + 0 = 2000
      expect(result.inputTokensPerLang).toBe(2000);
      // outputTokensPerLang = 15 * 100 + 0 = 1500
      expect(result.outputTokensPerLang).toBe(1500);
      expect(result.totalTokensPerLang).toBe(3500);
    });

    it('should handle both counts as zero', () => {
      const result = service.estimateTokensPerLanguage(0, 0);

      expect(result.inputTokensPerLang).toBe(0);
      expect(result.outputTokensPerLang).toBe(0);
      expect(result.totalTokensPerLang).toBe(0);
    });

    it('should have totalTokensPerLang equal sum of input and output', () => {
      const result = service.estimateTokensPerLanguage(75, 2400);

      expect(result.totalTokensPerLang).toBe(
        result.inputTokensPerLang + result.outputTokensPerLang,
      );
    });
  });

  // ── calculatePricePerLanguage ───────────────────────────────────────────────

  describe('calculatePricePerLanguage()', () => {
    it('should calculate correct price for 100 keys / 1000 tokens (gpt-5.2)', () => {
      const pricePerLanguage = service.calculatePricePerLanguage(1000, 100);

      // Manual calculation (gpt-5.2: input $1.75, output $14.00 per 1M):
      // inputTokensPerLang = 20*100 + 1000/4 = 2250
      // outputTokensPerLang = 15*100 + 1000/4 = 1750
      // costPerLang = (2250*1.75 + 1750*14.0) / 1_000_000 = (3937.5 + 24500) / 1_000_000 = 0.0284375
      // pricePerLanguage = costPerLang * 2 buffer = 0.0284375 * 2 = 0.056875 → rounded to 0.0569
      expect(pricePerLanguage).toBeCloseTo(0.0569, 3);
    });

    it('should return a positive price', () => {
      expect(service.calculatePricePerLanguage(500, 50)).toBeGreaterThan(0);
    });

    it('should return higher price for more keys', () => {
      const fewKeys = service.calculatePricePerLanguage(1000, 10);
      const manyKeys = service.calculatePricePerLanguage(1000, 200);

      expect(manyKeys).toBeGreaterThan(fewKeys);
    });

    it('should return higher price for more tokens', () => {
      const fewTokens = service.calculatePricePerLanguage(500, 50);
      const manyTokens = service.calculatePricePerLanguage(5000, 50);

      expect(manyTokens).toBeGreaterThan(fewTokens);
    });

    it('should return a price rounded to at most 4 decimal places', () => {
      const price = service.calculatePricePerLanguage(1234, 87);
      const decimals = (price.toString().split('.')[1] ?? '').length;

      expect(decimals).toBeLessThanOrEqual(4);
    });
  });

  // ── calculateTotalPrice ─────────────────────────────────────────────────────

  describe('calculateTotalPrice()', () => {
    const pricePerLanguage = 0.5;
    const languageCount = 10;

    it('should calculate total price without priority and without ICU', () => {
      const result = service.calculateTotalPrice(
        pricePerLanguage,
        languageCount,
      );

      // totalPrice = 9.99 + (0.5 * 10) + 0 + 0 = 14.99
      expect(result.baseFee).toBe(PRICING.BASE_FEE);
      expect(result.subtotal).toBe(5);
      expect(result.priorityFee).toBe(0);
      expect(result.icuFee).toBe(0);
      expect(result.totalPrice).toBe(14.99);
    });

    it('should add ICU fee when hasICU=true', () => {
      const result = service.calculateTotalPrice(
        pricePerLanguage,
        languageCount,
        false,
        true,
      );

      // totalPrice = 9.99 + 5 + 0 + 5 = 19.99
      expect(result.icuFee).toBe(ICU_COMPLEXITY_FEE);
      expect(result.totalPrice).toBe(19.99);
    });

    it('should add priority fee when hasPriority=true', () => {
      const result = service.calculateTotalPrice(
        pricePerLanguage,
        languageCount,
        true,
        false,
      );

      // totalPrice = 9.99 + 5 + 5 + 0 = 19.99
      expect(result.priorityFee).toBe(PRICING.PRIORITY_FEE);
      expect(result.icuFee).toBe(0);
      expect(result.totalPrice).toBe(19.99);
    });

    it('should add both ICU and priority fees when both are true', () => {
      const result = service.calculateTotalPrice(
        pricePerLanguage,
        languageCount,
        true,
        true,
      );

      // totalPrice = 9.99 + 5 + 5 + 5 = 24.99
      expect(result.icuFee).toBe(ICU_COMPLEXITY_FEE);
      expect(result.priorityFee).toBe(PRICING.PRIORITY_FEE);
      expect(result.totalPrice).toBe(24.99);
    });

    it('should have ICU fee exactly $5.00 more than the non-ICU total', () => {
      const withICU = service.calculateTotalPrice(
        pricePerLanguage,
        languageCount,
        false,
        true,
      );
      const withoutICU = service.calculateTotalPrice(
        pricePerLanguage,
        languageCount,
        false,
        false,
      );

      expect(withICU.totalPrice - withoutICU.totalPrice).toBeCloseTo(
        ICU_COMPLEXITY_FEE,
        2,
      );
    });

    it('should have priority fee exactly $5.00 more than the non-priority total', () => {
      const withPriority = service.calculateTotalPrice(
        pricePerLanguage,
        languageCount,
        true,
        false,
      );
      const withoutPriority = service.calculateTotalPrice(
        pricePerLanguage,
        languageCount,
        false,
        false,
      );

      expect(withPriority.totalPrice - withoutPriority.totalPrice).toBeCloseTo(
        PRICING.PRIORITY_FEE,
        2,
      );
    });

    it('should enforce minimum price when subtotal is tiny', () => {
      const result = service.calculateTotalPrice(0.0001, 1, false, false);

      expect(result.totalPrice).toBeGreaterThanOrEqual(PRICING.MINIMUM_PRICE);
    });

    it('should still add ICU fee on top of minimum price', () => {
      const result = service.calculateTotalPrice(0.0001, 1, false, true);

      expect(result.icuFee).toBe(ICU_COMPLEXITY_FEE);
      expect(result.totalPrice).toBeGreaterThanOrEqual(
        PRICING.MINIMUM_PRICE + ICU_COMPLEXITY_FEE,
      );
    });

    it('should still add priority fee on top of minimum price', () => {
      const result = service.calculateTotalPrice(0.0001, 1, true, false);

      // MINIMUM_PRICE (9.99) + PRIORITY_FEE (5.0) = 14.99
      // Use toBeCloseTo to avoid floating-point precision issues with 9.99 + 5.0
      expect(result.totalPrice).toBeCloseTo(
        PRICING.MINIMUM_PRICE + PRICING.PRIORITY_FEE,
        2,
      );
    });

    it('should return correct shape with all fields', () => {
      const result = service.calculateTotalPrice(0.5, 3, true, true);

      expect(result).toMatchObject({
        baseFee: expect.any(Number),
        pricePerLanguage: 0.5,
        languageCount: 3,
        subtotal: expect.any(Number),
        priorityFee: expect.any(Number),
        icuFee: expect.any(Number),
        totalPrice: expect.any(Number),
      });
    });

    it('should handle zero languages', () => {
      const result = service.calculateTotalPrice(0.5, 0, false, false);

      expect(result.subtotal).toBe(0);
      expect(result.totalPrice).toBe(PRICING.MINIMUM_PRICE);
    });

    it('should handle realistic next-intl scenario: 52 langs, 200 keys, ICU', () => {
      const pricePerLang = service.calculatePricePerLanguage(8000, 200);
      const result = service.calculateTotalPrice(pricePerLang, 52, false, true);

      expect(result.icuFee).toBe(ICU_COMPLEXITY_FEE);
      expect(result.totalPrice).toBeGreaterThan(
        PRICING.BASE_FEE + ICU_COMPLEXITY_FEE,
      );
      expect(result.languageCount).toBe(52);
    });
  });

  // ── validatePrice ───────────────────────────────────────────────────────────

  describe('validatePrice()', () => {
    it('should return isValid=true when price matches exactly', () => {
      const pricePerLanguage = 0.5;
      const languageCount = 10;

      // Expected: 9.99 + 5 = 14.99
      const result = service.validatePrice(
        14.99,
        pricePerLanguage,
        languageCount,
        false,
        false,
      );

      expect(result.isValid).toBe(true);
      expect(result.expectedPrice).toBe(14.99);
      expect(result.difference).toBe(0);
    });

    it('should return isValid=true for small rounding difference within tolerance', () => {
      const result = service.validatePrice(14.985, 0.5, 10, false, false);

      // difference = |14.985 - 14.99| = 0.005 <= 0.01 tolerance
      expect(result.isValid).toBe(true);
    });

    it('should return isValid=false when price is manipulated lower', () => {
      const result = service.validatePrice(10.0, 0.5, 10, false, false);

      // Expected: 14.99, difference: ~4.99 >> tolerance
      expect(result.isValid).toBe(false);
      expect(result.expectedPrice).toBe(14.99);
      expect(result.difference).toBeGreaterThan(PRICING.VALIDATION_TOLERANCE);
    });

    it('should return isValid=false when ICU fee is omitted from FE price', () => {
      // FE sends price without ICU fee, BE expects it
      const result = service.validatePrice(14.99, 0.5, 10, false, true);

      // Expected: 19.99 (with ICU), FE sent: 14.99
      expect(result.isValid).toBe(false);
      expect(result.expectedPrice).toBe(19.99);
    });

    it('should return isValid=true when ICU fee is correctly included', () => {
      const result = service.validatePrice(19.99, 0.5, 10, false, true);

      expect(result.isValid).toBe(true);
    });

    it('should return isValid=false when priority fee is missing', () => {
      // FE sent price without priority fee
      const result = service.validatePrice(14.99, 0.5, 10, true, false);

      // Expected: 19.99 (with priority), FE sent: 14.99
      expect(result.isValid).toBe(false);
      expect(result.expectedPrice).toBe(19.99);
    });

    it('should return isValid=false when both ICU and priority fees are missing', () => {
      const result = service.validatePrice(14.99, 0.5, 10, true, true);

      // Expected: 24.99 (priority + ICU), FE sent: 14.99
      expect(result.isValid).toBe(false);
      expect(result.expectedPrice).toBe(24.99);
    });

    it('should return isValid=true for correct price with both fees included', () => {
      const result = service.validatePrice(24.99, 0.5, 10, true, true);

      expect(result.isValid).toBe(true);
    });

    it('should include difference in result', () => {
      const result = service.validatePrice(9.99, 0.5, 10, false, false);

      expect(result.difference).toBeCloseTo(5.0, 2);
    });
  });

  // ── getters ─────────────────────────────────────────────────────────────────

  describe('getters', () => {
    it('should return PRICING.BASE_FEE from getBaseFee()', () => {
      expect(service.getBaseFee()).toBe(PRICING.BASE_FEE);
    });

    it('should return PRICING.PRIORITY_FEE from getPriorityFee()', () => {
      expect(service.getPriorityFee()).toBe(PRICING.PRIORITY_FEE);
    });

    it('should return the ICU complexity fee ($5.00) from getIcuFee()', () => {
      expect(service.getIcuFee()).toBe(ICU_COMPLEXITY_FEE);
    });

    it('should return PRICING.MINIMUM_PRICE from getMinimumPrice()', () => {
      expect(service.getMinimumPrice()).toBe(PRICING.MINIMUM_PRICE);
    });
  });

  // ── integration: full pricing flow ─────────────────────────────────────────

  describe('integration: full next-intl pricing flow', () => {
    it('should calculate consistent prices through the full flow (no ICU)', () => {
      const tokenCount = 12450;
      const keyCount = 156;

      const pricePerLanguage = service.calculatePricePerLanguage(
        tokenCount,
        keyCount,
      );
      expect(pricePerLanguage).toBeGreaterThan(0);

      const languageCount = 7;
      const calculation = service.calculateTotalPrice(
        pricePerLanguage,
        languageCount,
        false,
        false,
      );
      expect(calculation.totalPrice).toBeGreaterThan(PRICING.BASE_FEE);

      const validation = service.validatePrice(
        calculation.totalPrice,
        pricePerLanguage,
        languageCount,
        false,
        false,
      );
      expect(validation.isValid).toBe(true);
    });

    it('should calculate consistent prices through the full flow (with ICU)', () => {
      const tokenCount = 8000;
      const keyCount = 120;

      const pricePerLanguage = service.calculatePricePerLanguage(
        tokenCount,
        keyCount,
      );

      const languageCount = 10;
      const calculation = service.calculateTotalPrice(
        pricePerLanguage,
        languageCount,
        false,
        true,
      );

      expect(calculation.icuFee).toBe(ICU_COMPLEXITY_FEE);

      const validation = service.validatePrice(
        calculation.totalPrice,
        pricePerLanguage,
        languageCount,
        false,
        true,
      );
      expect(validation.isValid).toBe(true);
    });

    it('should produce token estimates identical to Chrome for the same input', () => {
      // Both formulas match: input = 20*keys + tokens/4, output = 15*keys + tokens/4
      const keyCount = 100;
      const tokenCount = 1000;

      const { inputTokensPerLang, outputTokensPerLang } =
        service.estimateTokensPerLanguage(keyCount, tokenCount);

      const chromeInput = 20 * keyCount + tokenCount / 4;
      const chromeOutput = 15 * keyCount + tokenCount / 4;

      expect(inputTokensPerLang).toBe(chromeInput);
      expect(outputTokensPerLang).toBe(chromeOutput);
    });

    it('should add priority + ICU together for exactly $10 over standard price', () => {
      const pricePerLanguage = 0.8;
      const languageCount = 5;

      const standard = service.calculateTotalPrice(
        pricePerLanguage,
        languageCount,
        false,
        false,
      );
      const both = service.calculateTotalPrice(
        pricePerLanguage,
        languageCount,
        true,
        true,
      );

      expect(both.totalPrice - standard.totalPrice).toBeCloseTo(
        PRICING.PRIORITY_FEE + ICU_COMPLEXITY_FEE,
        2,
      );
    });
  });
});
