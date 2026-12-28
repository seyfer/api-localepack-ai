import { beforeEach, afterEach, describe, it, expect, vi } from 'vitest';
import { Test, TestingModule } from '@nestjs/testing';
import { ConfigService } from '@nestjs/config';
import { OpenAIService, ChromeMessage } from '../../src/openai/openai.service';
import { FormatType } from '../../src/orders/domain/format-type.enum';

describe('OpenAIService', () => {
  let service: OpenAIService;
  let mockChatCreate: ReturnType<typeof vi.fn>;

  const mockConfigService = {
    get: vi.fn((key: string) => {
      const config: Record<string, any> = {
        'openai.apiKey': 'test-api-key',
        'openai.model': 'gpt-4o',
        'openai.maxRetries': 3,
        'openai.retryDelay': 100,
      };
      return config[key];
    }),
  };

  beforeEach(async () => {
    vi.clearAllMocks();

    mockChatCreate = vi.fn();

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        OpenAIService,
        {
          provide: ConfigService,
          useValue: mockConfigService,
        },
      ],
    }).compile();

    module.useLogger(false);

    service = module.get<OpenAIService>(OpenAIService);

    // Directly replace the OpenAI instance on the service
    (service as any).openai = {
      chat: {
        completions: {
          create: mockChatCreate,
        },
      },
    };
  });

  afterEach(() => {
    vi.resetModules();
  });

  it('should be defined', () => {
    expect(service).toBeDefined();
  });

  describe('getModel', () => {
    it('should return the configured model', () => {
      expect(service.getModel()).toBe('gpt-4o');
    });
  });

  describe('detectLanguage', () => {
    it('should detect English for English text', async () => {
      mockChatCreate.mockResolvedValueOnce({
        choices: [{ message: { content: 'en' } }],
      });

      const result = await service.detectLanguage('Hello, how are you?');

      expect(result).toBe('en');
      expect(mockChatCreate).toHaveBeenCalledWith(
        expect.objectContaining({
          model: 'gpt-4o',
          temperature: 0,
          max_completion_tokens: 10,
        }),
      );
    });

    it('should detect Spanish for Spanish text', async () => {
      mockChatCreate.mockResolvedValueOnce({
        choices: [{ message: { content: 'es' } }],
      });

      const result = await service.detectLanguage('Hola, ¿cómo estás?');

      expect(result).toBe('es');
    });

    it('should return "en" for empty text', async () => {
      const result = await service.detectLanguage('');

      expect(result).toBe('en');
      expect(mockChatCreate).not.toHaveBeenCalled();
    });

    it('should return "en" for invalid response', async () => {
      mockChatCreate.mockResolvedValueOnce({
        choices: [{ message: { content: 'invalid-response-123' } }],
      });

      const result = await service.detectLanguage('Some text');

      expect(result).toBe('en');
    });

    it('should handle language codes with region', async () => {
      mockChatCreate.mockResolvedValueOnce({
        choices: [{ message: { content: 'zh_CN' } }],
      });

      const result = await service.detectLanguage('你好');

      expect(result).toBe('zh_cn');
    });
  });

  describe('translateToEnglish', () => {
    it('should return text as-is if already English', async () => {
      const result = await service.translateToEnglish('Hello world', 'en');

      expect(result).toBe('Hello world');
      expect(mockChatCreate).not.toHaveBeenCalled();
    });

    it('should return empty text as-is', async () => {
      const result = await service.translateToEnglish('', 'de');

      expect(result).toBe('');
      expect(mockChatCreate).not.toHaveBeenCalled();
    });

    it('should translate non-English text to English', async () => {
      mockChatCreate.mockResolvedValueOnce({
        choices: [{ message: { content: 'Hello world' } }],
      });

      const result = await service.translateToEnglish('Hallo Welt', 'de');

      expect(result).toBe('Hello world');
      expect(mockChatCreate).toHaveBeenCalledWith(
        expect.objectContaining({
          model: 'gpt-4o',
          temperature: 0.3,
        }),
      );
    });

    it('should preserve placeholders in translation', async () => {
      mockChatCreate.mockResolvedValueOnce({
        choices: [
          { message: { content: 'Hello $USER$, you have $COUNT$ messages' } },
        ],
      });

      const result = await service.translateToEnglish(
        'Hallo $USER$, du hast $COUNT$ Nachrichten',
        'de',
      );

      expect(result).toBe('Hello $USER$, you have $COUNT$ messages');
    });
  });

  describe('translateBatch', () => {
    const sampleContent: Record<string, ChromeMessage> = {
      greeting: {
        message: 'Hello $USER$!',
        description: 'Greeting shown to the user',
        placeholders: {
          user: {
            content: '$1',
            example: 'John',
          },
        },
      },
      welcome: {
        message: 'Welcome to our app',
        description: 'Welcome message',
      },
    };

    it('should return empty object for empty content', async () => {
      const result = await service.translateBatch({
        content: {},
        sourceLanguage: 'en',
        targetLanguage: 'de',
      });

      expect(result).toEqual({});
      expect(mockChatCreate).not.toHaveBeenCalled();
    });

    it('should translate batch of messages', async () => {
      const translatedContent = {
        greeting: {
          message: 'Hallo $USER$!',
          description: 'Greeting shown to the user',
          placeholders: {
            user: {
              content: '$1',
              example: 'John',
            },
          },
        },
        welcome: {
          message: 'Willkommen in unserer App',
          description: 'Welcome message',
        },
      };

      mockChatCreate.mockResolvedValueOnce({
        choices: [{ message: { content: JSON.stringify(translatedContent) } }],
      });

      const result = await service.translateBatch({
        content: sampleContent,
        sourceLanguage: 'en',
        targetLanguage: 'de',
      });

      expect(result).toEqual(translatedContent);
      expect(mockChatCreate).toHaveBeenCalledWith(
        expect.objectContaining({
          model: 'gpt-4o',
          response_format: { type: 'json_object' },
          temperature: 0.3,
        }),
      );
    });

    it('should restore code-tag content the model altered, keeping translated prose', async () => {
      // Build segments once so original and expectations cannot drift apart.
      const cronCode = '<code>0 9 * * 1-5</code>';
      const jsonCode = `<code2>[{"name": "John", "age": 30}]</code2>`;
      const original: Record<string, ChromeMessage> = {
        cron: {
          message: `${cronCode} — at 9:00 AM on weekdays. Convert ${jsonCode} to a row.`,
        },
      };
      // Model translated the prose AND wrongly touched code content (en-dash in
      // the cron, translated/altered keys and values inside the JSON snippet).
      const modelOutput = {
        cron: {
          message:
            '<code>0 9 * * 1–5</code> — um 9:00 Uhr werktags. Konvertiere ' +
            '<code2>[{"Name": "Johann", "alter": 30}]</code2> in eine Zeile.',
        },
      };
      mockChatCreate.mockResolvedValueOnce({
        choices: [{ message: { content: JSON.stringify(modelOutput) } }],
      });

      const result = await service.translateBatch({
        content: original,
        sourceLanguage: 'en',
        targetLanguage: 'de',
        formatType: FormatType.NEXTJS,
      });

      // Code content restored verbatim...
      expect(result.cron.message).toContain(cronCode);
      expect(result.cron.message).toContain(jsonCode);
      // ...while the translated prose is preserved.
      expect(result.cron.message).toContain('um 9:00 Uhr werktags');
      expect(result.cron.message).toContain('in eine Zeile');
    });

    it('should skip code-tag restore when the model changed tag structure', async () => {
      const original: Record<string, ChromeMessage> = {
        item: { message: 'Run <code>npm test</code> now.' },
      };
      // Model dropped the closing tag / removed the code tag entirely.
      const modelOutput = {
        item: { message: 'Führe jetzt npm test aus.' },
      };
      mockChatCreate.mockResolvedValueOnce({
        choices: [{ message: { content: JSON.stringify(modelOutput) } }],
      });

      const result = await service.translateBatch({
        content: original,
        sourceLanguage: 'en',
        targetLanguage: 'de',
        formatType: FormatType.NEXTJS,
      });

      // No surgery attempted — translated value passes through unchanged.
      expect(result.item.message).toBe('Führe jetzt npm test aus.');
    });

    it('should include extension name in prompt when provided', async () => {
      mockChatCreate.mockResolvedValueOnce({
        choices: [{ message: { content: JSON.stringify(sampleContent) } }],
      });

      await service.translateBatch({
        content: sampleContent,
        sourceLanguage: 'en',
        targetLanguage: 'de',
        extensionName: 'My Cool Extension',
      });

      const call = mockChatCreate.mock.calls[0][0];
      const systemMessage = call.messages.find(
        (m: { role: string }) => m.role === 'system',
      );
      expect(systemMessage.content).toContain('My Cool Extension');
      // Default (translateExtensionName undefined => true): instruct translation
      expect(systemMessage.content).toContain('Translate or adapt this name');
    });

    it('should instruct preserving the app name when translateExtensionName is false', async () => {
      mockChatCreate.mockResolvedValueOnce({
        choices: [{ message: { content: JSON.stringify(sampleContent) } }],
      });

      await service.translateBatch({
        content: sampleContent,
        sourceLanguage: 'en',
        targetLanguage: 'de',
        extensionName: 'My Cool Extension',
        translateExtensionName: false,
      });

      const call = mockChatCreate.mock.calls[0][0];
      const systemMessage = call.messages.find(
        (m: { role: string }) => m.role === 'system',
      );
      expect(systemMessage.content).toContain('My Cool Extension');
      expect(systemMessage.content).toContain(
        'Do NOT translate, transliterate, or alter this name',
      );
    });

    it('should include strict non-English rule when strictNonEnglish is enabled', async () => {
      mockChatCreate.mockResolvedValueOnce({
        choices: [{ message: { content: JSON.stringify(sampleContent) } }],
      });

      await service.translateBatch({
        content: sampleContent,
        sourceLanguage: 'en',
        targetLanguage: 'uk',
        strictNonEnglish: true,
      });

      const call = mockChatCreate.mock.calls[0][0];
      const systemMessage = call.messages.find(
        (m: { role: string }) => m.role === 'system',
      );
      expect(systemMessage.content).toContain(
        'do not leave full-sentence UI strings in English',
      );
    });

    it('should use Next.js prompt for next-intl formatType', async () => {
      mockChatCreate.mockResolvedValueOnce({
        choices: [{ message: { content: JSON.stringify(sampleContent) } }],
      });

      await service.translateBatch({
        content: sampleContent,
        sourceLanguage: 'en',
        targetLanguage: 'de',
        formatType: 'next-intl',
      });

      const call = mockChatCreate.mock.calls[0][0];
      const systemMessage = call.messages.find(
        (m: { role: string }) => m.role === 'system',
      );
      expect(systemMessage.content).toContain('Next.js application UI strings');
      expect(systemMessage.content).not.toContain('Chrome extension');
    });

    it('should include strict non-English rule in Next.js prompt when enabled', async () => {
      mockChatCreate.mockResolvedValueOnce({
        choices: [{ message: { content: JSON.stringify(sampleContent) } }],
      });

      await service.translateBatch({
        content: sampleContent,
        sourceLanguage: 'en',
        targetLanguage: 'uk',
        formatType: 'next-intl',
        strictNonEnglish: true,
      });

      const call = mockChatCreate.mock.calls[0][0];
      const systemMessage = call.messages.find(
        (m: { role: string }) => m.role === 'system',
      );
      expect(systemMessage.content).toContain('Next.js application UI strings');
      expect(systemMessage.content).toContain(
        'do not leave full-sentence UI strings in English',
      );
    });

    it('should preserve descriptions and placeholders', async () => {
      const translatedWithPreserved = {
        greeting: {
          message: 'Hallo $USER$!',
          // Description might be wrong from API
          description: 'Wrong description',
          placeholders: {
            user: {
              content: 'wrong',
              example: 'wrong',
            },
          },
        },
      };

      mockChatCreate.mockResolvedValueOnce({
        choices: [
          { message: { content: JSON.stringify(translatedWithPreserved) } },
        ],
      });

      const result = await service.translateBatch({
        content: {
          greeting: sampleContent.greeting,
        },
        sourceLanguage: 'en',
        targetLanguage: 'de',
      });

      // Service should preserve original description and placeholders
      expect(result.greeting.description).toBe('Greeting shown to the user');
      expect(result.greeting.placeholders).toEqual(
        sampleContent.greeting.placeholders,
      );
    });

    it('should handle missing keys by falling back to original', async () => {
      // API returns incomplete response
      const incompleteResponse = {
        greeting: {
          message: 'Hallo $USER$!',
        },
        // 'welcome' key is missing
      };

      mockChatCreate.mockResolvedValueOnce({
        choices: [{ message: { content: JSON.stringify(incompleteResponse) } }],
      });

      const result = await service.translateBatch({
        content: sampleContent,
        sourceLanguage: 'en',
        targetLanguage: 'de',
      });

      // Missing key should be filled with original
      expect(result.welcome).toEqual(sampleContent.welcome);
    });

    it('should throw error for invalid JSON response', async () => {
      mockChatCreate.mockResolvedValueOnce({
        choices: [{ message: { content: 'not valid json' } }],
      });

      await expect(
        service.translateBatch({
          content: sampleContent,
          sourceLanguage: 'en',
          targetLanguage: 'de',
        }),
      ).rejects.toThrow('Invalid JSON response from OpenAI');
    });

    it('should throw error for empty response', async () => {
      mockChatCreate.mockResolvedValueOnce({
        choices: [{ message: { content: null } }],
      });

      await expect(
        service.translateBatch({
          content: sampleContent,
          sourceLanguage: 'en',
          targetLanguage: 'de',
        }),
      ).rejects.toThrow('Empty response from OpenAI');
    });
  });

  describe('i18next prompt', () => {
    it('should use i18next-specific prompt when formatType is I18NEXT', async () => {
      mockChatCreate.mockResolvedValueOnce({
        choices: [
          {
            message: {
              content: JSON.stringify({ greeting: 'Hallo {{name}}' }),
            },
          },
        ],
      });

      await service.translateBatch({
        content: { greeting: 'Hello {{name}}' } as unknown as Record<
          string,
          ChromeMessage
        >,
        sourceLanguage: 'en',
        targetLanguage: 'de',
        formatType: FormatType.I18NEXT,
      });

      const call = mockChatCreate.mock.calls[0][0];
      const systemMessage = call.messages.find(
        (m: { role: string }) => m.role === 'system',
      );
      expect(systemMessage.content.toLowerCase()).toContain('i18next');
      expect(systemMessage.content).toMatch(/\{\{name\}\}|\{\{variable\}\}/);
    });
  });

  describe('vue-i18n prompt', () => {
    it('should use vue-i18n-specific prompt when formatType is VUE_I18N', async () => {
      mockChatCreate.mockResolvedValueOnce({
        choices: [
          {
            message: {
              content: JSON.stringify({ greeting: 'Hallo, {name}!' }),
            },
          },
        ],
      });

      await service.translateBatch({
        content: { greeting: 'Hello, {name}!' } as unknown as Record<
          string,
          ChromeMessage
        >,
        sourceLanguage: 'en',
        targetLanguage: 'de',
        formatType: FormatType.VUE_I18N,
      });

      const call = mockChatCreate.mock.calls[0][0];
      const systemMessage = call.messages.find(
        (m: { role: string }) => m.role === 'system',
      );
      expect(systemMessage.content.toLowerCase()).toContain('vue');
      expect(systemMessage.content).toContain('{name}');
    });

    it('should mention pipe-separated plurals in vue-i18n prompt', async () => {
      mockChatCreate.mockResolvedValueOnce({
        choices: [
          {
            message: {
              content: JSON.stringify({
                items: 'kein Artikel | ein Artikel | {n} Artikel',
              }),
            },
          },
        ],
      });

      await service.translateBatch({
        content: {
          items: 'no items | one item | {n} items',
        } as unknown as Record<string, ChromeMessage>,
        sourceLanguage: 'en',
        targetLanguage: 'de',
        formatType: FormatType.VUE_I18N,
      });

      const call = mockChatCreate.mock.calls[0][0];
      const systemMessage = call.messages.find(
        (m: { role: string }) => m.role === 'system',
      );
      expect(systemMessage.content).toMatch(/pipe|plural|\|/i);
    });

    it('should mention linked messages in vue-i18n prompt', async () => {
      mockChatCreate.mockResolvedValueOnce({
        choices: [
          {
            message: {
              content: JSON.stringify({ greeting: 'Hallo' }),
            },
          },
        ],
      });

      await service.translateBatch({
        content: { greeting: 'Hello' } as unknown as Record<
          string,
          ChromeMessage
        >,
        sourceLanguage: 'en',
        targetLanguage: 'de',
        formatType: FormatType.VUE_I18N,
      });

      const call = mockChatCreate.mock.calls[0][0];
      const systemMessage = call.messages.find(
        (m: { role: string }) => m.role === 'system',
      );
      expect(systemMessage.content).toContain('@:');
    });

    it('should include strict non-English rule in vue-i18n prompt when enabled', async () => {
      mockChatCreate.mockResolvedValueOnce({
        choices: [
          {
            message: {
              content: JSON.stringify({ greeting: 'Привіт' }),
            },
          },
        ],
      });

      await service.translateBatch({
        content: { greeting: 'Hello' } as unknown as Record<
          string,
          ChromeMessage
        >,
        sourceLanguage: 'en',
        targetLanguage: 'uk',
        formatType: FormatType.VUE_I18N,
        strictNonEnglish: true,
      });

      const call = mockChatCreate.mock.calls[0][0];
      const systemMessage = call.messages.find(
        (m: { role: string }) => m.role === 'system',
      );
      expect(systemMessage.content).toContain(
        'do not leave full-sentence UI strings in English',
      );
    });
  });

  describe('retry logic', () => {
    it('should retry on failure', async () => {
      mockChatCreate
        .mockRejectedValueOnce(new Error('API Error'))
        .mockRejectedValueOnce(new Error('API Error'))
        .mockResolvedValueOnce({
          choices: [{ message: { content: 'en' } }],
        });

      const result = await service.detectLanguage('Hello');

      expect(result).toBe('en');
      expect(mockChatCreate).toHaveBeenCalledTimes(3);
    });

    it('should throw after max retries', async () => {
      mockChatCreate.mockRejectedValue(new Error('Persistent API Error'));

      await expect(service.detectLanguage('Hello')).rejects.toThrow(
        'Persistent API Error',
      );

      expect(mockChatCreate).toHaveBeenCalledTimes(3); // maxRetries = 3
    });
  });
});
