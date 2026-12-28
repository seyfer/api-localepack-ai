import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { AllConfigType } from '../../config/config.type';
import {
  PRICING,
  getModelPricing,
  DEFAULT_MODEL,
} from '../constants/pricing.constants';

/**
 * Result of total price calculation
 */
export interface PriceCalculation {
  /** Base fee (minimum order fee) */
  baseFee: number;
  /** Price per target language (calculated from token count) */
  pricePerLanguage: number;
  /** Number of target languages */
  languageCount: number;
  /** Subtotal for languages (pricePerLanguage × languageCount) */
  subtotal: number;
  /** Priority processing fee ($10 if enabled, $0 otherwise) */
  priorityFee: number;
  /** Final total price (baseFee + subtotal + priorityFee) */
  totalPrice: number;
}

/**
 * Result of price validation
 */
export interface PriceValidationResult {
  /** Whether the provided price is valid */
  isValid: boolean;
  /** Expected price calculated by backend */
  expectedPrice: number;
  /** Difference between provided and expected price */
  difference: number;
}

/**
 * Token estimation result
 */
export interface TokenEstimation {
  /** Estimated input tokens per language */
  inputTokensPerLang: number;
  /** Estimated output tokens per language */
  outputTokensPerLang: number;
  /** Total estimated tokens per language */
  totalTokensPerLang: number;
}

/**
 * Service for calculating translation order prices.
 *
 * Pricing Formula (from localize-chrome.md):
 * 1. Token estimation:
 *    - inputTokensPerLang = 20 * keyCount + totalTokens / 4
 *    - outputTokensPerLang = 15 * keyCount + totalTokens / 4
 *
 * 2. Cost per language (model rates from MODEL_PRICING):
 *    - costPerLang = (inputTokens * inputCost + outputTokens * outputCost) / 1_000_000
 *
 * 3. Buffer (100%):
 *    - pricePerLang = costPerLang * 2
 *
 * 4. Final price:
 *    - totalPrice = baseFee + (pricePerLang * languageCount) + priorityFee
 */
@Injectable()
export class PricingService {
  private readonly model: string;

  constructor(private readonly configService: ConfigService<AllConfigType>) {
    this.model =
      this.configService.get('openai.model', { infer: true }) || DEFAULT_MODEL;
  }

  /**
   * Estimate tokens per language based on key count and total message tokens.
   *
   * @param keyCount - Number of message keys in the file
   * @param messageTokenCount - Total tokens in all message values
   * @returns Token estimation for input and output
   */
  estimateTokensPerLanguage(
    keyCount: number,
    messageTokenCount: number,
  ): TokenEstimation {
    // Input: System prompt + context overhead per key + portion of message tokens
    const inputTokensPerLang =
      PRICING.INPUT_TOKENS_KEY_MULTIPLIER * keyCount +
      messageTokenCount / PRICING.INPUT_TOKENS_MESSAGE_DIVISOR;

    // Output: Overhead per key + portion of message tokens (translations)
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
   * Calculate price per language based on token count.
   * Used after file upload to determine pricePerLanguage.
   *
   * @param tokenCount - Total tokens in all message values
   * @param keyCount - Number of message keys in the file
   * @returns Price per target language (rounded to 4 decimal places)
   */
  calculatePricePerLanguage(tokenCount: number, keyCount: number): number {
    const { inputTokensPerLang, outputTokensPerLang } =
      this.estimateTokensPerLanguage(keyCount, tokenCount);

    // Calculate cost per language using model-specific rates
    const pricing = getModelPricing(this.model);
    const costPerLang =
      (inputTokensPerLang * pricing.inputCostPerMillion +
        outputTokensPerLang * pricing.outputCostPerMillion) /
      1_000_000;

    // Apply buffer for API cost variations
    const pricePerLanguage = costPerLang * PRICING.COST_BUFFER_MULTIPLIER;

    // Round to 4 decimal places for precision
    return Math.round(pricePerLanguage * 10000) / 10000;
  }

  /**
   * Calculate total price for checkout.
   * Must match FE calculation exactly.
   *
   * Formula: baseFee + (pricePerLanguage × languageCount) + priorityFee
   *
   * @param pricePerLanguage - Price per target language (from calculatePricePerLanguage)
   * @param languageCount - Number of selected target languages
   * @param hasPriority - Whether priority processing is selected (+$10)
   * @returns Full price calculation breakdown
   */
  calculateTotalPrice(
    pricePerLanguage: number,
    languageCount: number,
    hasPriority: boolean = false,
  ): PriceCalculation {
    const baseFee = PRICING.BASE_FEE;
    const subtotal = pricePerLanguage * languageCount;
    const priorityFee = hasPriority ? PRICING.PRIORITY_FEE : 0;

    // Calculate total before applying minimum
    let totalPrice = baseFee + subtotal + priorityFee;

    // Apply minimum price (minimum applies to base + subtotal, not priority)
    const baseTotal = baseFee + subtotal;
    if (baseTotal < PRICING.MINIMUM_PRICE) {
      totalPrice = PRICING.MINIMUM_PRICE + priorityFee;
    }

    // Round to 2 decimal places for display
    totalPrice = Math.round(totalPrice * 100) / 100;

    return {
      baseFee,
      pricePerLanguage,
      languageCount,
      subtotal: Math.round(subtotal * 100) / 100,
      priorityFee,
      totalPrice,
    };
  }

  /**
   * Validate FE-provided price matches BE calculation.
   * Used during checkout to prevent price manipulation.
   *
   * @param fePrice - Price displayed/submitted by frontend
   * @param pricePerLanguage - Price per language (stored in order)
   * @param languageCount - Number of selected target languages
   * @param hasPriority - Whether priority processing is selected
   * @returns Validation result with expected price
   */
  validatePrice(
    fePrice: number,
    pricePerLanguage: number,
    languageCount: number,
    hasPriority: boolean,
  ): PriceValidationResult {
    const calculation = this.calculateTotalPrice(
      pricePerLanguage,
      languageCount,
      hasPriority,
    );

    const difference = Math.abs(fePrice - calculation.totalPrice);
    const isValid = difference <= PRICING.VALIDATION_TOLERANCE;

    return {
      isValid,
      expectedPrice: calculation.totalPrice,
      difference,
    };
  }

  /**
   * Get the base fee constant.
   */
  getBaseFee(): number {
    return PRICING.BASE_FEE;
  }

  /**
   * Get the priority fee constant.
   */
  getPriorityFee(): number {
    return PRICING.PRIORITY_FEE;
  }

  /**
   * Get the minimum price constant.
   */
  getMinimumPrice(): number {
    return PRICING.MINIMUM_PRICE;
  }
}
