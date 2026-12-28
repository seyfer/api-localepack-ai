import { Injectable } from '@nestjs/common';
import { encode } from 'gpt-tokenizer';

/**
 * Token counting for pricing (Chrome extension messages).
 * Uses gpt-tokenizer for consistency with OpenAI tokenization.
 */
@Injectable()
export class TokenizerService {
  /**
   * Count tokens for a single message string.
   */
  countTokens(message: string): number {
    if (!message || typeof message !== 'string') {
      return 0;
    }
    return encode(message).length;
  }
}
