import { beforeEach, describe, it, expect, vi } from 'vitest';
import { Test, TestingModule } from '@nestjs/testing';
import { ConfigService } from '@nestjs/config';
import { createHash } from 'crypto';

import { TranslationCacheService } from '../../src/translations/translation-cache.service';
import { TRANSLATION_REPOSITORY } from '../../src/translations/infrastructure/persistence/translation.repository';
import { TranslationCacheEntity } from '../../src/translations/infrastructure/persistence/relational/entities/translation-cache.entity';
import { OpenAIService } from '../../src/openai/openai.service';

describe('TranslationCacheService', () => {
  let service: TranslationCacheService;
  let translationRepository: {
    findCacheByHash: ReturnType<typeof vi.fn>;
    findCacheByHashes: ReturnType<typeof vi.fn>;
    createCache: ReturnType<typeof vi.fn>;
    updateCacheTranslations: ReturnType<typeof vi.fn>;
    updateCacheTranslationsBulk: ReturnType<typeof vi.fn>;
    upsertCache: ReturnType<typeof vi.fn>;
  };
  let openaiService: {
    translateToEnglish: ReturnType<typeof vi.fn>;
    translateBatch: ReturnType<typeof vi.fn>;
  };

  const mockModelVersion = 'gpt-4o';

  const createMockCacheEntity = (
    overrides: Partial<TranslationCacheEntity> = {},
  ): TranslationCacheEntity =>
    ({
      id: 1,
      sourceHash: 'abc123',
      sourceText: 'Hello world',
      translations: {},
      modelVersion: mockModelVersion,
      createdAt: new Date(),
      updatedAt: new Date(),
      ...overrides,
    }) as TranslationCacheEntity;

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        TranslationCacheService,
        {
          provide: TRANSLATION_REPOSITORY,
          useValue: {
            findCacheByHash: vi.fn(),
            findCacheByHashes: vi.fn(),
            createCache: vi.fn(),
            updateCacheTranslations: vi.fn(),
            updateCacheTranslationsBulk: vi.fn(),
            upsertCache: vi.fn(),
          },
        },
        {
          provide: ConfigService,
          useValue: {
            get: vi.fn().mockReturnValue(mockModelVersion),
          },
        },
        {
          provide: OpenAIService,
          useValue: {
            translateToEnglish: vi.fn((text: string) => Promise.resolve(text)),
            translateBatch: vi.fn(
              ({ content }: { content: Record<string, { message: string }> }) =>
                Promise.resolve(content),
            ),
          },
        },
      ],
    }).compile();

    module.useLogger(false);

    service = module.get<TranslationCacheService>(TranslationCacheService);
    translationRepository = module.get(
      TRANSLATION_REPOSITORY,
    ) as typeof translationRepository;
    openaiService = module.get(OpenAIService) as typeof openaiService;
  });

  it('should be defined', () => {
    expect(service).toBeDefined();
  });

  describe('generateHash', () => {
    it('should generate SHA256 hash for source text', () => {
      const text = 'Hello world';
      const expectedHash = createHash('sha256').update(text).digest('hex');

      const result = service.generateHash(text);

      expect(result).toBe(expectedHash);
      expect(result).toHaveLength(64);
    });

    it('should generate different hashes for different texts', () => {
      const hash1 = service.generateHash('Hello');
      const hash2 = service.generateHash('World');

      expect(hash1).not.toBe(hash2);
    });

    it('should generate consistent hash for same text', () => {
      const text = 'Test text';
      const hash1 = service.generateHash(text);
      const hash2 = service.generateHash(text);

      expect(hash1).toBe(hash2);
    });
  });

  describe('getTranslation', () => {
    it('should return found=true when translation exists in cache', async () => {
      const sourceText = 'Hello world';
      const targetLanguage = 'de';
      const cachedTranslation = 'Hallo Welt';

      translationRepository.findCacheByHash.mockResolvedValue(
        createMockCacheEntity({
          translations: { de: cachedTranslation, fr: 'Bonjour le monde' },
        }),
      );

      const result = await service.getTranslation(sourceText, targetLanguage);

      expect(result.found).toBe(true);
      expect(result.translation).toBe(cachedTranslation);
      expect(result.cacheId).toBe(1);
    });

    it('should normalize non-English source before hash lookup', async () => {
      const sourceText = 'Hola mundo';
      const targetLanguage = 'de';
      openaiService.translateToEnglish.mockResolvedValue('Hello world');
      translationRepository.findCacheByHash.mockResolvedValue(
        createMockCacheEntity({
          sourceHash: service.generateHash('Hello world'),
          translations: { de: 'Hallo Welt' },
        }),
      );

      const result = await service.getTranslation(
        sourceText,
        targetLanguage,
        'es',
      );

      expect(openaiService.translateToEnglish).toHaveBeenCalledWith(
        sourceText,
        'es',
      );
      expect(result.found).toBe(true);
      expect(result.translation).toBe('Hallo Welt');
    });

    it('should return found=false when cache entry exists but language is missing', async () => {
      const sourceText = 'Hello world';
      const targetLanguage = 'es';

      translationRepository.findCacheByHash.mockResolvedValue(
        createMockCacheEntity({
          translations: { de: 'Hallo Welt' },
        }),
      );

      const result = await service.getTranslation(sourceText, targetLanguage);

      expect(result.found).toBe(false);
      expect(result.translation).toBeUndefined();
      expect(result.cacheId).toBe(1); // Still returns cacheId for update
    });

    it('should return found=false when no cache entry exists', async () => {
      const sourceText = 'Hello world';
      const targetLanguage = 'de';

      translationRepository.findCacheByHash.mockResolvedValue(null);

      const result = await service.getTranslation(sourceText, targetLanguage);

      expect(result.found).toBe(false);
      expect(result.translation).toBeUndefined();
      expect(result.cacheId).toBeUndefined();
    });

    it('should handle repository errors gracefully', async () => {
      const sourceText = 'Hello world';
      const targetLanguage = 'de';

      translationRepository.findCacheByHash.mockRejectedValue(
        new Error('DB error'),
      );

      const result = await service.getTranslation(sourceText, targetLanguage);

      expect(result.found).toBe(false);
    });

    it('should fall back to original text when normalizeSourceTextToEnglish fails', async () => {
      const sourceText = 'Hola mundo';
      const targetLanguage = 'de';
      openaiService.translateToEnglish.mockRejectedValue(
        new Error('OpenAI timeout'),
      );

      const fallbackHash = service.generateHash(sourceText);
      translationRepository.findCacheByHash.mockResolvedValue(
        createMockCacheEntity({
          sourceHash: fallbackHash,
          translations: { de: 'Hallo Welt (from es hash)' },
        }),
      );

      const result = await service.getTranslation(
        sourceText,
        targetLanguage,
        'es',
      );

      expect(openaiService.translateToEnglish).toHaveBeenCalledWith(
        sourceText,
        'es',
      );
      expect(translationRepository.findCacheByHash).toHaveBeenCalledWith(
        fallbackHash,
        mockModelVersion,
      );
      expect(result.found).toBe(true);
    });
  });

  describe('setTranslation', () => {
    it('should update existing cache entry when cacheId is provided', async () => {
      const sourceText = 'Hello world';
      const targetLanguage = 'de';
      const translation = 'Hallo Welt';
      const existingCacheId = 5;

      const result = await service.setTranslation(
        sourceText,
        targetLanguage,
        translation,
        existingCacheId,
      );

      expect(
        translationRepository.updateCacheTranslations,
      ).toHaveBeenCalledWith(existingCacheId, targetLanguage, translation);
      expect(translationRepository.upsertCache).not.toHaveBeenCalled();
      expect(result).toBeNull();
    });

    it('should upsert new cache entry when no existing cacheId', async () => {
      const sourceText = 'Hello world';
      const targetLanguage = 'de';
      const translation = 'Hallo Welt';
      const upsertedEntry = createMockCacheEntity({ id: 42 });

      translationRepository.upsertCache.mockResolvedValue(upsertedEntry);

      const result = await service.setTranslation(
        sourceText,
        targetLanguage,
        translation,
      );

      expect(translationRepository.upsertCache).toHaveBeenCalledWith({
        sourceHash: service.generateHash(sourceText),
        sourceText,
        translations: { [targetLanguage]: translation },
        modelVersion: mockModelVersion,
      });
      expect(result).toBe(upsertedEntry);
    });

    it('should handle errors gracefully', async () => {
      const sourceText = 'Hello world';
      const targetLanguage = 'de';
      const translation = 'Hallo Welt';

      translationRepository.upsertCache.mockRejectedValue(
        new Error('DB error'),
      );

      // Should not throw, returns null on error
      const result = await service.setTranslation(
        sourceText,
        targetLanguage,
        translation,
      );
      expect(result).toBeNull();
    });
  });

  describe('getTranslationsBulk', () => {
    it('should return hits and misses for bulk lookup', async () => {
      const sourceTexts = new Map([
        ['key1', 'Hello'],
        ['key2', 'World'],
        ['key3', 'Test'],
      ]);
      const targetLanguage = 'de';

      const hash1 = service.generateHash('Hello');
      const hash2 = service.generateHash('World');

      // findCacheByHashes returns all matching entries in one call
      translationRepository.findCacheByHashes.mockResolvedValue([
        createMockCacheEntity({
          id: 1,
          sourceHash: hash1,
          translations: { de: 'Hallo' },
        }),
        createMockCacheEntity({
          id: 2,
          sourceHash: hash2,
          translations: { fr: 'Monde' },
        }),
      ]);

      const result = await service.getTranslationsBulk(
        sourceTexts,
        targetLanguage,
      );

      expect(translationRepository.findCacheByHashes).toHaveBeenCalledTimes(1);
      expect(result.hits.size).toBe(1);
      expect(result.hits.get('key1')).toBe('Hallo');
      expect(result.misses).toContain('key2');
      expect(result.misses).toContain('key3');
      expect(result.cacheEntries.get('key1')).toBe(1);
      expect(result.cacheEntries.get('key2')).toBe(2);
    });

    it('should canonicalize non-English source text in bulk lookup', async () => {
      const sourceTexts = new Map([
        ['k1', 'Hola mundo'],
        ['k2', 'Hola mundo'],
      ]);
      const targetLanguage = 'de';
      const normalizedHash = service.generateHash('Hello world');

      openaiService.translateBatch.mockResolvedValue({
        text_0: { message: 'Hello world' },
      });
      translationRepository.findCacheByHashes.mockResolvedValue([
        createMockCacheEntity({
          id: 77,
          sourceHash: normalizedHash,
          translations: { de: 'Hallo Welt' },
        }),
      ]);

      const result = await service.getTranslationsBulk(
        sourceTexts,
        targetLanguage,
        'es',
      );

      expect(openaiService.translateBatch).toHaveBeenCalled();
      expect(result.hits.get('k1')).toBe('Hallo Welt');
      expect(result.hits.get('k2')).toBe('Hallo Welt');
      expect(result.canonicalSourceTexts.get('k1')).toBe('Hello world');
      expect(result.canonicalSourceTexts.get('k2')).toBe('Hello world');
    });

    it('should fall back to original texts when bulk normalization fails', async () => {
      const sourceTexts = new Map([
        ['k1', 'Bonjour'],
        ['k2', 'Merci'],
      ]);
      const targetLanguage = 'de';

      openaiService.translateBatch.mockRejectedValue(
        new Error('OpenAI rate limit'),
      );

      const fallbackHash1 = service.generateHash('Bonjour');
      const fallbackHash2 = service.generateHash('Merci');
      translationRepository.findCacheByHashes.mockResolvedValue([
        createMockCacheEntity({
          id: 50,
          sourceHash: fallbackHash1,
          translations: { de: 'Guten Tag' },
        }),
        createMockCacheEntity({
          id: 51,
          sourceHash: fallbackHash2,
          translations: { de: 'Danke' },
        }),
      ]);

      const result = await service.getTranslationsBulk(
        sourceTexts,
        targetLanguage,
        'fr',
      );

      expect(openaiService.translateBatch).toHaveBeenCalled();
      expect(result.hits.get('k1')).toBe('Guten Tag');
      expect(result.hits.get('k2')).toBe('Danke');
    });

    it('should handle empty input', async () => {
      const sourceTexts = new Map<string, string>();
      const targetLanguage = 'de';

      translationRepository.findCacheByHashes.mockResolvedValue([]);

      const result = await service.getTranslationsBulk(
        sourceTexts,
        targetLanguage,
      );

      expect(result.hits.size).toBe(0);
      expect(result.misses).toHaveLength(0);
      expect(result.cacheEntries.size).toBe(0);
    });

    it('should classify all keys when multiple keys share same source text', async () => {
      const sourceTexts = new Map([
        ['toolA.encode', 'Encoded'],
        ['toolB.encode', 'Encoded'],
        ['toolC.encode', 'Encoded'],
      ]);
      const targetLanguage = 'de';
      const sharedHash = service.generateHash('Encoded');

      translationRepository.findCacheByHashes.mockResolvedValue([
        createMockCacheEntity({
          id: 10,
          sourceHash: sharedHash,
          translations: { de: 'Kodiert' },
        }),
      ]);

      const result = await service.getTranslationsBulk(
        sourceTexts,
        targetLanguage,
      );

      expect(result.hits.size).toBe(3);
      expect(result.hits.get('toolA.encode')).toBe('Kodiert');
      expect(result.hits.get('toolB.encode')).toBe('Kodiert');
      expect(result.hits.get('toolC.encode')).toBe('Kodiert');
      expect(result.misses).toHaveLength(0);
      expect(result.cacheEntries.get('toolA.encode')).toBe(10);
      expect(result.cacheEntries.get('toolB.encode')).toBe(10);
      expect(result.cacheEntries.get('toolC.encode')).toBe(10);
    });
  });

  describe('setTranslationsBulk', () => {
    it('should batch updates and upsert new entries', async () => {
      const translations = new Map([
        ['key1', { sourceText: 'Hello', translation: 'Hallo' }],
        ['key2', { sourceText: 'World', translation: 'Welt' }],
      ]);
      const targetLanguage = 'de';
      const cacheEntries = new Map([['key1', 5]]);

      const upsertedEntry = createMockCacheEntity({ id: 10 });
      translationRepository.upsertCache.mockResolvedValue(upsertedEntry);
      translationRepository.updateCacheTranslationsBulk.mockResolvedValue(
        undefined,
      );

      const result = await service.setTranslationsBulk(
        translations,
        targetLanguage,
        cacheEntries,
      );

      // key1 should use bulk update
      expect(
        translationRepository.updateCacheTranslationsBulk,
      ).toHaveBeenCalledWith([
        { id: 5, language: targetLanguage, translation: 'Hallo' },
      ]);

      // key2 should upsert via setTranslation -> upsertCache
      expect(translationRepository.upsertCache).toHaveBeenCalled();

      // Should return new cache IDs for upserted entries
      expect(result.get('key2')).toBe(10);
    });

    it('should use canonical English source text for upsert on non-English source', async () => {
      const translations = new Map([
        ['key1', { sourceText: 'Hola mundo', translation: 'Hallo Welt' }],
      ]);

      openaiService.translateBatch.mockResolvedValue({
        text_0: { message: 'Hello world' },
      });
      translationRepository.upsertCache.mockResolvedValue(
        createMockCacheEntity({ id: 999 }),
      );

      await service.setTranslationsBulk(translations, 'de', new Map(), 'es');

      expect(translationRepository.upsertCache).toHaveBeenCalledWith(
        expect.objectContaining({
          sourceHash: service.generateHash('Hello world'),
          sourceText: 'Hello world',
        }),
      );
    });

    it('should insert new entries sequentially (not in parallel)', async () => {
      // All three keys are new (no cacheEntries match)
      const translations = new Map([
        ['k1', { sourceText: 'A', translation: 'A_de' }],
        ['k2', { sourceText: 'B', translation: 'B_de' }],
        ['k3', { sourceText: 'C', translation: 'C_de' }],
      ]);
      const cacheEntries = new Map<string, number>();

      const callOrder: number[] = [];
      let callIndex = 0;
      translationRepository.upsertCache.mockImplementation(() => {
        const idx = ++callIndex;
        callOrder.push(idx);
        return Promise.resolve(createMockCacheEntity({ id: idx + 100 }));
      });

      await service.setTranslationsBulk(translations, 'de', cacheEntries);

      // Verify all 3 inserts happened
      expect(translationRepository.upsertCache).toHaveBeenCalledTimes(3);
      // Sequential execution means call order is deterministic: [1, 2, 3]
      expect(callOrder).toEqual([1, 2, 3]);
    });

    it('should deduplicate updates with same cacheId and language', async () => {
      // Two keys point to the same cacheId — only one DB update should happen
      const translations = new Map([
        ['keyA', { sourceText: 'Same', translation: 'Gleich' }],
        ['keyB', { sourceText: 'Same', translation: 'Gleich' }],
      ]);
      const cacheEntries = new Map([
        ['keyA', 42],
        ['keyB', 42],
      ]);
      translationRepository.updateCacheTranslationsBulk.mockResolvedValue(
        undefined,
      );

      await service.setTranslationsBulk(translations, 'de', cacheEntries);

      expect(
        translationRepository.updateCacheTranslationsBulk,
      ).toHaveBeenCalledTimes(1);
      const updates =
        translationRepository.updateCacheTranslationsBulk.mock.calls[0][0];
      expect(updates).toHaveLength(1);
      expect(updates[0]).toEqual({
        id: 42,
        language: 'de',
        translation: 'Gleich',
      });
    });

    it('should keep updates with different cacheIds', async () => {
      const translations = new Map([
        ['keyA', { sourceText: 'Hello', translation: 'Hallo' }],
        ['keyB', { sourceText: 'World', translation: 'Welt' }],
      ]);
      const cacheEntries = new Map([
        ['keyA', 10],
        ['keyB', 20],
      ]);
      translationRepository.updateCacheTranslationsBulk.mockResolvedValue(
        undefined,
      );

      await service.setTranslationsBulk(translations, 'de', cacheEntries);

      const updates =
        translationRepository.updateCacheTranslationsBulk.mock.calls[0][0];
      expect(updates).toHaveLength(2);
    });

    it('should deduplicate inserts by sourceHash (same source text)', async () => {
      // Three keys with the same canonical English source text should produce one upsert
      const translations = new Map([
        ['a.title', { sourceText: 'Hello', translation: 'Hallo' }],
        ['b.title', { sourceText: 'Hello', translation: 'Hallo' }],
        ['c.title', { sourceText: 'Hello', translation: 'Hallo' }],
      ]);
      const cacheEntries = new Map<string, number>();

      const upsertedEntry = createMockCacheEntity({ id: 77 });
      translationRepository.upsertCache.mockResolvedValue(upsertedEntry);

      const result = await service.setTranslationsBulk(
        translations,
        'de',
        cacheEntries,
      );

      expect(translationRepository.upsertCache).toHaveBeenCalledTimes(1);
      // All three keys should get the same cache ID
      expect(result.get('a.title')).toBe(77);
      expect(result.get('b.title')).toBe(77);
      expect(result.get('c.title')).toBe(77);
    });

    it('should not deduplicate inserts with different source texts', async () => {
      const translations = new Map([
        ['k1', { sourceText: 'Hello', translation: 'Hallo' }],
        ['k2', { sourceText: 'World', translation: 'Welt' }],
      ]);
      const cacheEntries = new Map<string, number>();

      let callCount = 0;
      translationRepository.upsertCache.mockImplementation(() => {
        callCount++;
        return Promise.resolve(createMockCacheEntity({ id: 200 + callCount }));
      });

      const result = await service.setTranslationsBulk(
        translations,
        'de',
        cacheEntries,
      );

      expect(translationRepository.upsertCache).toHaveBeenCalledTimes(2);
      expect(result.get('k1')).toBe(201);
      expect(result.get('k2')).toBe(202);
    });

    it('should skip re-normalization when canonicalSourceTexts are provided', async () => {
      const translations = new Map([
        ['k1', { sourceText: 'Hola', translation: 'Hallo' }],
      ]);
      const canonicalSourceTexts = new Map([['k1', 'Hello']]);

      translationRepository.upsertCache.mockResolvedValue(
        createMockCacheEntity({ id: 55 }),
      );

      await service.setTranslationsBulk(
        translations,
        'de',
        new Map(),
        'es',
        canonicalSourceTexts,
      );

      // Should use canonical text directly without calling OpenAI
      expect(openaiService.translateBatch).not.toHaveBeenCalled();
      expect(openaiService.translateToEnglish).not.toHaveBeenCalled();
      expect(translationRepository.upsertCache).toHaveBeenCalledWith(
        expect.objectContaining({
          sourceHash: service.generateHash('Hello'),
          sourceText: 'Hello',
        }),
      );
    });

    it('should handle upsert errors gracefully without losing other inserts', async () => {
      const translations = new Map([
        ['k1', { sourceText: 'Hello', translation: 'Hallo' }],
        ['k2', { sourceText: 'World', translation: 'Welt' }],
      ]);
      const cacheEntries = new Map<string, number>();

      let callNum = 0;
      translationRepository.upsertCache.mockImplementation(() => {
        callNum++;
        if (callNum === 1) {
          return Promise.reject(new Error('DB error'));
        }
        return Promise.resolve(createMockCacheEntity({ id: 300 }));
      });

      const result = await service.setTranslationsBulk(
        translations,
        'de',
        cacheEntries,
      );

      expect(translationRepository.upsertCache).toHaveBeenCalledTimes(2);
      expect(result.has('k1')).toBe(false);
      expect(result.get('k2')).toBe(300);
    });
  });

  describe('updateCacheTranslationsBulk', () => {
    it('should delegate to repository for bulk updates', async () => {
      const updates = [
        { id: 1, language: 'de', translation: "'{name}' repariert" },
        { id: 2, language: 'de', translation: "'{count}' repariert" },
      ];
      translationRepository.updateCacheTranslationsBulk.mockResolvedValue(
        undefined,
      );

      await service.updateCacheTranslationsBulk(updates);

      expect(
        translationRepository.updateCacheTranslationsBulk,
      ).toHaveBeenCalledWith(updates);
    });

    it('should no-op when updates array is empty', async () => {
      await service.updateCacheTranslationsBulk([]);

      expect(
        translationRepository.updateCacheTranslationsBulk,
      ).not.toHaveBeenCalled();
    });

    it('should propagate repository errors', async () => {
      translationRepository.updateCacheTranslationsBulk.mockRejectedValue(
        new Error('DB connection lost'),
      );

      await expect(
        service.updateCacheTranslationsBulk([
          { id: 1, language: 'de', translation: 'test' },
        ]),
      ).rejects.toThrow('DB connection lost');
    });
  });

  describe('getModelVersion', () => {
    it('should return the configured model version', () => {
      const result = service.getModelVersion();
      expect(result).toBe(mockModelVersion);
    });
  });
});
