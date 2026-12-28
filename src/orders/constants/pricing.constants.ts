/**
 * OpenAI model pricing (Standard tier, per 1M tokens).
 * Source: https://platform.openai.com/docs/pricing
 */
export interface ModelPricing {
  inputCostPerMillion: number;
  cachedInputCostPerMillion?: number;
  outputCostPerMillion: number;
}

// Only current-generation GPT-5.x text models are listed — these are the
// models suitable for the translation workload. Legacy families (GPT-4.x,
// GPT-4o, o-series, GPT-4/3.5, davinci/babbage) are intentionally excluded.
export const MODEL_PRICING: Record<string, ModelPricing> = {
  // GPT-5.5 series (flagship)
  'gpt-5.5': {
    inputCostPerMillion: 5.0,
    cachedInputCostPerMillion: 0.5,
    outputCostPerMillion: 30.0,
  },
  'gpt-5.5-pro': { inputCostPerMillion: 30.0, outputCostPerMillion: 180.0 },

  // GPT-5.4 series
  'gpt-5.4': {
    inputCostPerMillion: 2.5,
    cachedInputCostPerMillion: 0.25,
    outputCostPerMillion: 15.0,
  },
  'gpt-5.4-mini': {
    inputCostPerMillion: 0.75,
    cachedInputCostPerMillion: 0.075,
    outputCostPerMillion: 4.5,
  },
  'gpt-5.4-nano': {
    inputCostPerMillion: 0.2,
    cachedInputCostPerMillion: 0.02,
    outputCostPerMillion: 1.25,
  },
  'gpt-5.4-pro': { inputCostPerMillion: 30.0, outputCostPerMillion: 180.0 },

  // GPT-5.2 series
  'gpt-5.2': {
    inputCostPerMillion: 1.75,
    cachedInputCostPerMillion: 0.175,
    outputCostPerMillion: 14.0,
  },
  'gpt-5.2-pro': { inputCostPerMillion: 21.0, outputCostPerMillion: 168.0 },

  // GPT-5.1
  'gpt-5.1': {
    inputCostPerMillion: 1.25,
    cachedInputCostPerMillion: 0.125,
    outputCostPerMillion: 10.0,
  },

  // GPT-5 series
  'gpt-5': {
    inputCostPerMillion: 1.25,
    cachedInputCostPerMillion: 0.125,
    outputCostPerMillion: 10.0,
  },
  'gpt-5-mini': {
    inputCostPerMillion: 0.25,
    cachedInputCostPerMillion: 0.025,
    outputCostPerMillion: 2.0,
  },
  'gpt-5-nano': {
    inputCostPerMillion: 0.05,
    cachedInputCostPerMillion: 0.005,
    outputCostPerMillion: 0.4,
  },
  'gpt-5-pro': { inputCostPerMillion: 15.0, outputCostPerMillion: 120.0 },
} as const;

export const DEFAULT_MODEL = 'gpt-5.4';

/**
 * Get pricing for a given model, falling back to the default model.
 */
export function getModelPricing(model: string): ModelPricing {
  return MODEL_PRICING[model] ?? MODEL_PRICING[DEFAULT_MODEL];
}

/**
 * Pricing constants for translation orders.
 *
 * Formula from localize-chrome.md:
 * - Token estimation:
 *   inputTokensPerLang = 20 * keyCount + totalTokens / 4
 *   outputTokensPerLang = 15 * keyCount + totalTokens / 4
 *
 * - Cost per language (model rates from MODEL_PRICING):
 *   costPerLang = (inputTokens * INPUT_COST + outputTokens * OUTPUT_COST) / 1_000_000
 *
 * - Buffer (100%):
 *   pricePerLang = costPerLang * 2
 *
 * - Final price:
 *   totalPrice = baseFee + (pricePerLang * languageCount) + priorityFee
 */
export const PRICING = {
  // Token estimation multipliers
  // Input: 20 tokens overhead per key + 1/4 of message tokens
  INPUT_TOKENS_KEY_MULTIPLIER: 20,
  INPUT_TOKENS_MESSAGE_DIVISOR: 4,
  // Output: 15 tokens overhead per key + 1/4 of message tokens
  OUTPUT_TOKENS_KEY_MULTIPLIER: 15,
  OUTPUT_TOKENS_MESSAGE_DIVISOR: 4,

  // Buffer for API cost variations (100%)
  COST_BUFFER_MULTIPLIER: 2,

  // Base fee (minimum order price)
  BASE_FEE: 9.99,

  // Minimum total price (before priority fee)
  MINIMUM_PRICE: 9.99,

  // Priority processing fee (+$5)
  // Priority orders get higher BullMQ queue priority (10 vs 1) for faster processing
  PRIORITY_FEE: 5.0,

  // Price validation tolerance (for rounding differences)
  VALIDATION_TOLERANCE: 0.01, // 1 cent
} as const;

export type PricingConstants = typeof PRICING;
