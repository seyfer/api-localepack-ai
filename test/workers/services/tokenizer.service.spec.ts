import { beforeEach, describe, it, expect, vi } from 'vitest';
import { Test, TestingModule } from '@nestjs/testing';
import { TokenizerService } from '../../../src/workers/services/tokenizer.service';

describe('TokenizerService', () => {
  let service: TokenizerService;

  beforeEach(async () => {
    vi.clearAllMocks();

    const module: TestingModule = await Test.createTestingModule({
      providers: [TokenizerService],
    }).compile();

    module.useLogger(false);
    service = module.get<TokenizerService>(TokenizerService);
  });

  it('should be defined', () => {
    expect(service).toBeDefined();
  });

  it('should return zero for empty or non-string input', () => {
    expect(service.countTokens('')).toBe(0);
    expect(service.countTokens(null as unknown as string)).toBe(0);
    expect(service.countTokens(undefined as unknown as string)).toBe(0);
    expect(service.countTokens(123 as unknown as string)).toBe(0);
  });

  it('should count tokens for a sample messages.json payload', () => {
    const sampleMessages = {
      appName: { message: 'LocalePack' },
      signIn: { message: 'Sign in with Google' },
      welcome: { message: 'Your account is ready.' },
      itemCount: { message: 'You have {count} items.' },
    };

    const expectedTokenCounts: Record<string, number> = {
      appName: 2,
      signIn: 4,
      welcome: 5,
      itemCount: 7,
    };

    const actualTokenCounts: Record<string, number> = {};

    for (const [key, value] of Object.entries(sampleMessages)) {
      actualTokenCounts[key] = service.countTokens(value.message);
    }

    expect(actualTokenCounts).toEqual(expectedTokenCounts);

    const totalTokens = Object.values(actualTokenCounts).reduce(
      (sum, count) => sum + count,
      0,
    );

    expect(totalTokens).toBe(18);
  });

  it('should count tokens for longer and unicode text', () => {
    const longText = 'Hello world '.repeat(50);
    const count = service.countTokens(longText);
    expect(count).toBeGreaterThan(0);
    expect(Number.isInteger(count)).toBe(true);
  });
});
