import { Inject, Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createHash } from 'crypto';

import {
  TRANSLATION_REPOSITORY,
  TranslationRepository,
} from './infrastructure/persistence/translation.repository';
import { TranslationCacheEntity } from './infrastructure/persistence/relational/entities/translation-cache.entity';
import { AllConfigType } from '../config/config.type';
import { ChromeMessage, OpenAIService } from '../openai/openai.service';
import { DEFAULT_MODEL } from '../orders/constants/pricing.constants';

/**
 * Result of a cache lookup
 */
export interface CacheLookupResult {
  /** Whether a cache entry was found */
  found: boolean;
  /** The cached translation (if found) */
  translation?: string;
  /** The cache entry ID (for updates) */
  cacheId?: number;
}

/**
 * Result of a bulk cache lookup
 */
export interface BulkCacheLookupResult {
  /** Keys that were found in cache */
  hits: Map<string, string>;
  /** Keys that were not found in cache */
  misses: string[];
  /** Cache entries for potential updates (key -> cacheId) */
  cacheEntries: Map<string, number>;
  /** Canonicalized source text used for hashing (key -> sourceTextInEnglish) */
  canonicalSourceTexts: Map<string, string>;
}

/**
 * Service for translation caching with hash-based lookup.
 *
 * The cache uses SHA256 hashing of source text to enable reuse of translations
 * across orders. When the same English text is encountered, we can return
 * the cached translation instead of calling OpenAI again.
 *
 * Cache key: SHA256(sourceText) + modelVersion
 * Cache value: JSONB { language: translation, ... }
 */
@Injectable()
export class TranslationCacheService {
  private readonly logger = new Logger(TranslationCacheService.name);
  private readonly modelVersion: string;

  constructor(
    @Inject(TRANSLATION_REPOSITORY)
    private readonly translationRepository: TranslationRepository,
    private readonly configService: ConfigService<AllConfigType>,
    private readonly openaiService: OpenAIService,
  ) {
    this.modelVersion =
      this.configService.get('openai.model', { infer: true }) || DEFAULT_MODEL;
  }

  /**
   * Generate SHA256 hash of source text for cache lookup.
   *
   * @param sourceText - The original text to hash
   * @returns 64-character hex string
   */
  generateHash(sourceText: string): string {
    return createHash('sha256').update(sourceText).digest('hex');
  }

  /**
   * Look up a cached translation for a single source text.
   *
   * @param sourceText - The original English text
   * @param targetLanguage - Target language code (e.g., 'de', 'fr')
   * @returns Cache lookup result
   */
  async getTranslation(
    sourceText: string,
    targetLanguage: string,
    sourceLanguage: string = 'en',
  ): Promise<CacheLookupResult> {
    const canonicalSourceText = await this.normalizeSourceTextToEnglish(
      sourceText,
      sourceLanguage,
    );
    const sourceHash = this.generateHash(canonicalSourceText);

    try {
      const cacheEntry = await this.translationRepository.findCacheByHash(
        sourceHash,
        this.modelVersion,
      );

      if (!cacheEntry) {
        return { found: false };
      }

      const translation = cacheEntry.translations[targetLanguage];
      if (translation !== undefined) {
        return {
          found: true,
          translation,
          cacheId: cacheEntry.id,
        };
      }

      // Cache entry exists but doesn't have this language yet
      return {
        found: false,
        cacheId: cacheEntry.id,
      };
    } catch (error) {
      this.logger.error(
        `Error looking up cache for hash ${sourceHash}:`,
        error,
      );
      return { found: false };
    }
  }

  /**
   * Store a translation in the cache.
   * Creates a new cache entry or updates an existing one with the new language.
   *
   * @param sourceText - The original English text
   * @param targetLanguage - Target language code
   * @param translation - The translated text
   * @param existingCacheId - Optional existing cache entry ID for updates
   */
  async setTranslation(
    sourceText: string,
    targetLanguage: string,
    translation: string,
    existingCacheId?: number,
    sourceLanguage: string = 'en',
  ): Promise<TranslationCacheEntity | null> {
    const canonicalSourceText = await this.normalizeSourceTextToEnglish(
      sourceText,
      sourceLanguage,
    );
    const sourceHash = this.generateHash(canonicalSourceText);

    try {
      if (existingCacheId) {
        // Update existing cache entry with new language
        await this.translationRepository.updateCacheTranslations(
          existingCacheId,
          targetLanguage,
          translation,
        );
        this.logger.debug(
          `Updated cache entry ${existingCacheId} with ${targetLanguage} translation`,
        );
        return null;
      }

      // Atomic upsert — handles races between concurrent workers
      const entry = await this.translationRepository.upsertCache({
        sourceHash,
        sourceText: canonicalSourceText,
        translations: { [targetLanguage]: translation },
        modelVersion: this.modelVersion,
      });
      this.logger.debug(
        `Upserted cache entry ${entry.id} for hash ${sourceHash.substring(0, 8)}...`,
      );
      return entry;
    } catch (error) {
      // Log but don't fail - caching is a performance optimization
      this.logger.error(`Error storing cache for hash ${sourceHash}:`, error);
      return null;
    }
  }

  /**
   * Bulk lookup translations for multiple source texts.
   * More efficient than individual lookups for batch processing.
   *
   * @param sourceTexts - Map of key -> source text
   * @param targetLanguage - Target language code
   * @returns Bulk cache lookup result with hits, misses, and cache IDs
   */
  async getTranslationsBulk(
    sourceTexts: Map<string, string>,
    targetLanguage: string,
    sourceLanguage: string = 'en',
  ): Promise<BulkCacheLookupResult> {
    const hits = new Map<string, string>();
    const misses: string[] = [];
    const cacheEntries = new Map<string, number>();
    const canonicalSourceTexts = await this.normalizeSourceTextsToEnglishBulk(
      sourceTexts,
      sourceLanguage,
    );

    // Build hash -> keys lookup (multiple keys can share same source text/hash)
    const hashToKeys = new Map<string, string[]>();
    for (const [key, text] of canonicalSourceTexts) {
      const hash = this.generateHash(text);
      const keys = hashToKeys.get(hash);
      if (keys) {
        keys.push(key);
      } else {
        hashToKeys.set(hash, [key]);
      }
    }

    try {
      // Single bulk query for all hashes
      const allHashes = Array.from(hashToKeys.keys());
      const entries = await this.translationRepository.findCacheByHashes(
        allHashes,
        this.modelVersion,
      );

      // Build hash -> entry map from results
      const entryByHash = new Map<string, TranslationCacheEntity>();
      for (const entry of entries) {
        entryByHash.set(entry.sourceHash, entry);
      }

      // Classify hits/misses
      for (const [hash, keys] of hashToKeys) {
        const cacheEntry = entryByHash.get(hash);
        if (cacheEntry) {
          const translation = cacheEntry.translations[targetLanguage];
          for (const key of keys) {
            cacheEntries.set(key, cacheEntry.id);
            if (translation !== undefined) {
              hits.set(key, translation);
            } else {
              misses.push(key);
            }
          }
        } else {
          for (const key of keys) {
            misses.push(key);
          }
        }
      }
    } catch (error) {
      this.logger.error(`Error in bulk cache lookup:`, error);
      // On failure, treat all as misses
      for (const keys of hashToKeys.values()) {
        misses.push(...keys);
      }
    }

    this.logger.debug(
      `Bulk cache lookup: ${hits.size} hits, ${misses.length} misses for ${targetLanguage} (1 query)`,
    );

    return { hits, misses, cacheEntries, canonicalSourceTexts };
  }

  /**
   * Bulk store translations in the cache.
   *
   * @param translations - Map of key -> { sourceText, translation }
   * @param targetLanguage - Target language code
   * @param cacheEntries - Optional map of key -> existing cache IDs
   */
  async setTranslationsBulk(
    translations: Map<string, { sourceText: string; translation: string }>,
    targetLanguage: string,
    cacheEntries?: Map<string, number>,
    sourceLanguage: string = 'en',
    canonicalSourceTexts?: Map<string, string>,
  ): Promise<Map<string, number>> {
    const newCacheIds = new Map<string, number>();
    let effectiveCanonicalSourceTexts = canonicalSourceTexts;
    if (!effectiveCanonicalSourceTexts) {
      const sourceTexts = new Map<string, string>();
      for (const [key, value] of translations) {
        sourceTexts.set(key, value.sourceText);
      }
      effectiveCanonicalSourceTexts =
        await this.normalizeSourceTextsToEnglishBulk(
          sourceTexts,
          sourceLanguage,
        );
    }

    // Split into updates (have existing cacheId) and inserts (need upsert)
    const rawUpdates: Array<{
      id: number;
      language: string;
      translation: string;
    }> = [];
    const rawInserts: Array<{
      key: string;
      sourceHash: string;
      sourceText: string;
      translation: string;
    }> = [];

    for (const [key, { sourceText, translation }] of translations) {
      const existingCacheId = cacheEntries?.get(key);
      const canonicalSourceText =
        effectiveCanonicalSourceTexts.get(key) ?? sourceText;
      if (existingCacheId) {
        rawUpdates.push({
          id: existingCacheId,
          language: targetLanguage,
          translation,
        });
      } else {
        const sourceHash = this.generateHash(canonicalSourceText);
        rawInserts.push({
          key,
          sourceHash,
          sourceText: canonicalSourceText,
          translation,
        });
      }
    }

    // Dedupe updates: keep one per unique (cacheId, language, translation)
    const updateDedup = new Map<
      string,
      { id: number; language: string; translation: string }
    >();
    for (const u of rawUpdates) {
      const dedupKey = `${u.id}|${u.language}`;
      if (!updateDedup.has(dedupKey)) {
        updateDedup.set(dedupKey, u);
      }
    }
    const updates = Array.from(updateDedup.values());

    if (rawUpdates.length !== updates.length) {
      this.logger.debug(
        `Cache update dedup: ${rawUpdates.length} -> ${updates.length} (${rawUpdates.length - updates.length} duplicates removed)`,
      );
    }

    if (updates.length > 0) {
      try {
        await this.translationRepository.updateCacheTranslationsBulk(updates);
      } catch (error) {
        this.logger.error(`Error in bulk cache update:`, error);
      }
    }

    // Dedupe inserts by sourceHash to avoid repeated upserts for same source text
    const insertDedup = new Map<
      string,
      { keys: string[]; sourceText: string; translation: string }
    >();
    for (const { key, sourceHash, sourceText, translation } of rawInserts) {
      const dedupKey = `${sourceHash}|${this.modelVersion}`;
      const existing = insertDedup.get(dedupKey);
      if (existing) {
        existing.keys.push(key);
      } else {
        insertDedup.set(dedupKey, {
          keys: [key],
          sourceText,
          translation,
        });
      }
    }

    if (rawInserts.length !== insertDedup.size) {
      this.logger.debug(
        `Cache insert dedup: ${rawInserts.length} -> ${insertDedup.size} (${rawInserts.length - insertDedup.size} duplicates removed)`,
      );
    }

    // Sequential upserts using already-canonical EN text (skip re-normalization)
    if (insertDedup.size > 0) {
      for (const [
        ,
        { keys: dedupKeys, sourceText, translation },
      ] of insertDedup) {
        const sourceHash = this.generateHash(sourceText);
        try {
          const entry = await this.translationRepository.upsertCache({
            sourceHash,
            sourceText,
            translations: { [targetLanguage]: translation },
            modelVersion: this.modelVersion,
          });
          if (entry) {
            for (const k of dedupKeys) {
              newCacheIds.set(k, entry.id);
            }
            this.logger.debug(
              `Upserted cache entry ${entry.id} for hash ${sourceHash.substring(0, 8)}...`,
            );
          }
        } catch (error) {
          this.logger.error(
            `Error storing cache for hash ${sourceHash}:`,
            error,
          );
        }
      }
    }

    return newCacheIds;
  }

  /**
   * Update existing cache entries in bulk (e.g. to fix post-processing issues
   * discovered in previously cached translations).
   */
  async updateCacheTranslationsBulk(
    updates: Array<{ id: number; language: string; translation: string }>,
  ): Promise<void> {
    if (updates.length === 0) return;
    await this.translationRepository.updateCacheTranslationsBulk(updates);
  }

  /**
   * Get the current model version used for caching.
   */
  getModelVersion(): string {
    return this.modelVersion;
  }

  private async normalizeSourceTextToEnglish(
    sourceText: string,
    sourceLanguage: string,
  ): Promise<string> {
    if (sourceLanguage === 'en') {
      return sourceText;
    }

    try {
      return await this.openaiService.translateToEnglish(
        sourceText,
        sourceLanguage,
      );
    } catch (error) {
      this.logger.warn(
        `Failed to normalize source text to English for language "${sourceLanguage}", falling back to original text: ${(error as Error).message}`,
      );
      return sourceText;
    }
  }

  private async normalizeSourceTextsToEnglishBulk(
    sourceTexts: Map<string, string>,
    sourceLanguage: string,
  ): Promise<Map<string, string>> {
    if (sourceLanguage === 'en' || sourceTexts.size === 0) {
      return new Map(sourceTexts);
    }

    const uniqueTexts = Array.from(new Set(sourceTexts.values()));
    const content: Record<string, ChromeMessage> = {};
    for (let i = 0; i < uniqueTexts.length; i++) {
      content[`text_${i}`] = { message: uniqueTexts[i] };
    }

    const normalizedByOriginal = new Map<string, string>();
    try {
      const translated = await this.openaiService.translateBatch({
        content,
        sourceLanguage,
        targetLanguage: 'en',
      });

      for (let i = 0; i < uniqueTexts.length; i++) {
        const key = `text_${i}`;
        const original = uniqueTexts[i];
        const normalized = translated[key]?.message ?? original;
        normalizedByOriginal.set(original, normalized);
      }
    } catch (error) {
      this.logger.warn(
        `Bulk EN normalization failed for language "${sourceLanguage}", falling back to original texts: ${(error as Error).message}`,
      );
      for (const text of uniqueTexts) {
        normalizedByOriginal.set(text, text);
      }
    }

    const result = new Map<string, string>();
    for (const [key, original] of sourceTexts) {
      result.set(key, normalizedByOriginal.get(original) ?? original);
    }
    return result;
  }
}
