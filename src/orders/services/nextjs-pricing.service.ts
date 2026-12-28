import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { AllConfigType } from '../../config/config.type';
import {
  PRICING,
  getModelPricing,
  DEFAULT_MODEL,
} from '../constants/pricing.constants';
import {
  PriceCalculation,
  PriceValidationResult,
  TokenEstimation,
} from './pricing.service';

/**
 * ICU complexity fee applied when the file contains ICU plural/select messages.
 */
const ICU_COMPLEXITY_FEE = 5.0;

/**
 * Pricing service for Next.js i18n formats (next-intl, react-i18next, i18next, simple-json).
 *
 * Token estimation is identical to the Chrome PricingService. The only
 * difference is the optional ICU complexity fee (+$5.00) when hasICU is true.
 */
@Injectable()
export class NextjsPricingService {
  private readonly model: string;

  constructor(private readonly configService: ConfigService<AllConfigType>) {
    this.model =
      this.configService.get('openai.model', { infer: true }) || DEFAULT_MODEL;
  }

  /**
   * Estimate tokens per language for a next-intl file.
   */
  estimateTokensPerLanguage(
    keyCount: number,
    messageTokenCount: number,
  ): TokenEstimation {
    const inputTokensPerLang =
      PRICING.INPUT_TOKENS_KEY_MULTIPLIER * keyCount +
      messageTokenCount / PRICING.INPUT_TOKENS_MESSAGE_DIVISOR;

    const outputTokensPerLang =
      PRICING.OUTPUT_TOKENS_KEY_MULTIPLIER * keyCount +
      messageTokenCount / PRICING.OUTPUT_TOKENS_MESSAGE_DIVISOR;

    return {
      inputTokensPerLang,
      outputTokensPerLang,
      totalTokensPerLang: inputTokensPerLang + outputTokensPerLang,
    };
  }

  /**
   * Calculate price per language for a next-intl file.
   */
  calculatePricePerLanguage(tokenCount: number, keyCount: number): number {
    const { inputTokensPerLang, outputTokensPerLang } =
      this.estimateTokensPerLanguage(keyCount, tokenCount);

    const pricing = getModelPricing(this.model);
    const costPerLang =
      (inputTokensPerLang * pricing.inputCostPerMillion +
        outputTokensPerLang * pricing.outputCostPerMillion) /
      1_000_000;

    const pricePerLanguage = costPerLang * PRICING.COST_BUFFER_MULTIPLIER;

    return Math.round(pricePerLanguage * 10000) / 10000;
  }

  /**
   * Calculate total price including optional ICU complexity fee.
   */
  calculateTotalPrice(
    pricePerLanguage: number,
    languageCount: number,
    hasPriority: boolean = false,
    hasICU: boolean = false,
  ): PriceCalculation & { icuFee: number } {
    const baseFee = PRICING.BASE_FEE;
    const subtotal = pricePerLanguage * languageCount;
    const priorityFee = hasPriority ? PRICING.PRIORITY_FEE : 0;
    const icuFee = hasICU ? ICU_COMPLEXITY_FEE : 0;

    let totalPrice = baseFee + subtotal + priorityFee + icuFee;

    const baseTotal = baseFee + subtotal;
    if (baseTotal < PRICING.MINIMUM_PRICE) {
      totalPrice = PRICING.MINIMUM_PRICE + priorityFee + icuFee;
    }

    totalPrice = Math.round(totalPrice * 100) / 100;

    return {
      baseFee,
      pricePerLanguage,
      languageCount,
      subtotal: Math.round(subtotal * 100) / 100,
      priorityFee,
      totalPrice,
      icuFee,
    };
  }

  /**
   * Validate FE-provided price matches BE calculation.
   */
  validatePrice(
    fePrice: number,
    pricePerLanguage: number,
    languageCount: number,
    hasPriority: boolean,
    hasICU: boolean,
  ): PriceValidationResult {
    const calculation = this.calculateTotalPrice(
      pricePerLanguage,
      languageCount,
      hasPriority,
      hasICU,
    );

    const difference = Math.abs(fePrice - calculation.totalPrice);
    const isValid = difference <= PRICING.VALIDATION_TOLERANCE;

    return {
      isValid,
      expectedPrice: calculation.totalPrice,
      difference,
    };
  }

  getBaseFee(): number {
    return PRICING.BASE_FEE;
  }

  getPriorityFee(): number {
    return PRICING.PRIORITY_FEE;
  }

  getIcuFee(): number {
    return ICU_COMPLEXITY_FEE;
  }

  getMinimumPrice(): number {
    return PRICING.MINIMUM_PRICE;
  }
}
