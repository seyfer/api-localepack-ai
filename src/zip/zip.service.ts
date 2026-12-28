import { Inject, Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createClient, SupabaseClient } from '@supabase/supabase-js';
import archiver from 'archiver';
import { Readable } from 'stream';

import {
  TRANSLATION_REPOSITORY,
  TranslationRepository,
} from '../translations/infrastructure/persistence/translation.repository';
import { AllConfigType } from '../config/config.type';
import {
  STORAGE,
  getSourceFilePath,
  getZipFilePath,
} from '../orders/constants/storage.constants';
import { ChromeMessage } from '../openai/openai.service';
import { OutputStructure } from '../orders/domain/output-structure.enum';
import { FormatType } from '../orders/domain/format-type.enum';
import { FileFormat } from '../orders/domain/file-format.enum';
import { getFormatConfig } from '../orders/domain/format-config';
import { NamespaceMergeService } from '../workers/services/namespace-merge.service';
import * as yaml from 'js-yaml';

/**
 * Result of ZIP generation
 */
export interface ZipGenerationResult {
  /** Path to the generated ZIP file in Supabase Storage */
  zipPath: string;
  /** Size of the ZIP file in bytes */
  fileSize: number;
  /** Languages included in the ZIP */
  languages: string[];
}

/**
 * Service for generating ZIP archives of translated locale files.
 *
 * Generates Chrome extension _locales structure:
 * ```
 * _locales/
 *   de/messages.json
 *   fr/messages.json
 *   es/messages.json
 * ```
 */
@Injectable()
export class ZipService {
  private readonly logger = new Logger(ZipService.name);

  constructor(
    @Inject(TRANSLATION_REPOSITORY)
    private readonly translationRepository: TranslationRepository,
    private readonly configService: ConfigService<AllConfigType>,
  ) {}

  /**
   * Generate a ZIP archive containing all translations for an order.
   *
   * @param orderUUID - The order UUID
   * @param targetLanguages - Array of target language codes
   * @param sourceLanguage - Source language code
   * @returns ZIP generation result with path and size
   */
  async generateZip(
    orderUUID: string,
    targetLanguages: string[],
    sourceLanguage: string,
    outputStructure?: OutputStructure | null,
    formatType?: FormatType | null,
    namespaces?: string[] | null,
    fileFormat?: FileFormat | null,
  ): Promise<ZipGenerationResult> {
    // Include source language in the zip alongside target languages
    const allLanguages = targetLanguages.includes(sourceLanguage)
      ? [...targetLanguages]
      : [sourceLanguage, ...targetLanguages];

    this.logger.log(
      `Generating ZIP for order ${orderUUID} with ${allLanguages.length} languages (including source: ${sourceLanguage})`,
    );

    const supabase = this.createSupabaseClient();

    // 1. Download source file to get structure
    const sourceFilePath = getSourceFilePath(orderUUID, sourceLanguage);
    const sourceContent = await this.downloadFile(supabase, sourceFilePath);
    const sourceMessages = JSON.parse(
      sourceContent.toString('utf-8'),
    ) as Record<string, ChromeMessage>;

    // 2. Get all translations for this order
    const orderTranslations =
      await this.translationRepository.findOrderTranslationsByOrderUUID(
        orderUUID,
      );

    // 3. Group translations by language
    const translationsByLang = new Map<string, Map<string, string>>();
    for (const lang of targetLanguages) {
      translationsByLang.set(lang, new Map());
    }

    for (const ot of orderTranslations) {
      if (ot.isTranslated && ot.translationCache) {
        const langTranslations = translationsByLang.get(ot.language);
        if (langTranslations) {
          const cachedTranslation =
            ot.translationCache.translations[ot.language];
          if (cachedTranslation) {
            langTranslations.set(ot.messageKey, cachedTranslation);
          }
        }
      }
    }

    // Determine effective output structure
    const effectiveOutputStructure =
      outputStructure ?? getFormatConfig(formatType).defaultOutputStructure;

    // 4. Generate language files and create ZIP (including source language)
    // For NAMESPACE_FILES, we use a Map<string, Map<string, Buffer>> (lang -> namespace -> content)
    const languageFiles = new Map<string, Buffer>();
    const namespaceLanguageFiles = new Map<string, Map<string, Buffer>>();
    const useNamespaces =
      effectiveOutputStructure === OutputStructure.NAMESPACE_FILES &&
      namespaces &&
      namespaces.length > 0;

    const treatAsSingleFileMerge =
      effectiveOutputStructure === OutputStructure.SINGLE_FILE ||
      (effectiveOutputStructure === OutputStructure.NAMESPACE_FILES &&
        !useNamespaces);

    const isYaml = fileFormat === FileFormat.YAML;
    const fileExt = isYaml ? '.yml' : '.json';
    const contentType = isYaml ? 'text/yaml' : 'application/json';

    for (const lang of allLanguages) {
      const isSourceLang = lang === sourceLanguage;
      const translations = translationsByLang.get(lang);

      if (useNamespaces) {
        const flatSource = ZipService.flattenObject(
          sourceMessages as unknown as Record<string, unknown>,
        );
        const flatTranslations: Record<string, string> = {};
        for (const [key, sourceValue] of Object.entries(flatSource)) {
          const translatedMessage = isSourceLang
            ? undefined
            : translations?.get(key);
          flatTranslations[key] = translatedMessage || sourceValue;
        }

        const splitByNamespace = ZipService.splitByKnownNamespaces(
          flatTranslations,
          namespaces!,
        );

        const nsFiles = new Map<string, Buffer>();
        for (const [ns, nsTranslations] of splitByNamespace) {
          const nestedContent = this.unflattenKeys(nsTranslations);
          nsFiles.set(ns, ZipService.serializeContent(nestedContent, isYaml));
        }
        namespaceLanguageFiles.set(lang, nsFiles);
      } else if (treatAsSingleFileMerge) {
        const flatSource = ZipService.flattenObject(
          sourceMessages as unknown as Record<string, unknown>,
        );
        const flatTranslations: Record<string, string> = {};
        for (const [key, sourceValue] of Object.entries(flatSource)) {
          const translatedMessage = isSourceLang
            ? undefined
            : translations?.get(key);
          flatTranslations[key] = translatedMessage || sourceValue;
        }
        const nestedContent = this.unflattenKeys(flatTranslations);
        languageFiles.set(
          lang,
          ZipService.serializeContent(nestedContent, isYaml),
        );
      } else {
        const langContent: Record<string, ChromeMessage> = {};
        for (const [key, sourceMsg] of Object.entries(sourceMessages)) {
          const translatedMessage = isSourceLang
            ? undefined
            : translations?.get(key);
          langContent[key] = {
            message: translatedMessage || sourceMsg.message,
            ...(sourceMsg.description && {
              description: sourceMsg.description,
            }),
            ...(sourceMsg.placeholders && {
              placeholders: sourceMsg.placeholders,
            }),
          };
        }
        languageFiles.set(
          lang,
          ZipService.serializeContent(langContent, isYaml),
        );
      }
    }

    // 5. Create ZIP archive
    const archiveOutputStructure: OutputStructure = useNamespaces
      ? effectiveOutputStructure
      : treatAsSingleFileMerge
        ? OutputStructure.SINGLE_FILE
        : effectiveOutputStructure;

    const zipBuffer = useNamespaces
      ? await this.createNamespaceZipArchive(namespaceLanguageFiles, fileExt)
      : await this.createZipArchive(
          languageFiles,
          archiveOutputStructure,
          fileExt,
        );

    // 6. Upload individual language files to ready_pack
    if (useNamespaces) {
      for (const [lang, nsFiles] of namespaceLanguageFiles) {
        for (const [ns, content] of nsFiles) {
          const langPath = `${orderUUID}/${lang}/${ns}${fileExt}`;
          await this.uploadFile(supabase, langPath, content, contentType);
          this.logger.debug(`Uploaded ${langPath}`);
        }
      }
    } else {
      for (const [lang, content] of languageFiles) {
        const langPath =
          archiveOutputStructure === OutputStructure.SINGLE_FILE
            ? `${orderUUID}/${lang}${fileExt}`
            : `${orderUUID}/_locales/${lang}/messages${fileExt}`;
        await this.uploadFile(supabase, langPath, content, contentType);
        this.logger.debug(`Uploaded ${langPath}`);
      }
    }

    // 7. Upload ZIP file
    const zipPath = getZipFilePath(orderUUID);
    await this.uploadFile(supabase, zipPath, zipBuffer, 'application/zip');
    this.logger.log(`Uploaded ZIP to ${zipPath} (${zipBuffer.length} bytes)`);

    return {
      zipPath,
      fileSize: zipBuffer.length,
      languages: allLanguages,
    };
  }

  private static serializeContent(
    content: Record<string, unknown>,
    asYaml: boolean,
  ): Buffer {
    const text = asYaml
      ? yaml.dump(content, { lineWidth: -1, quotingType: '"' })
      : JSON.stringify(content, null, 2);
    return Buffer.from(text, 'utf-8');
  }

  /**
   * Create a ZIP archive from language files.
   */
  private async createZipArchive(
    languageFiles: Map<string, Buffer>,
    outputStructure: OutputStructure = OutputStructure.LOCALE_FOLDERS,
    fileExt: string = '.json',
  ): Promise<Buffer> {
    return new Promise((resolve, reject) => {
      const chunks: Buffer[] = [];

      const archive = archiver('zip', {
        zlib: { level: 9 },
      });

      archive.on('data', (chunk: Buffer) => chunks.push(chunk));
      archive.on('end', () => resolve(Buffer.concat(chunks)));
      archive.on('error', reject);

      for (const [lang, content] of languageFiles) {
        const filePath =
          outputStructure === OutputStructure.SINGLE_FILE
            ? `${lang}${fileExt}`
            : `_locales/${lang}/messages${fileExt}`;

        archive.append(Readable.from(content), { name: filePath });
      }

      void archive.finalize();
    });
  }

  /**
   * Split merged namespace-prefixed keys back by known namespace.
   * Uses the same logic as NamespaceMergeService.split but without
   * requiring the full service dependency.
   */
  private static splitByKnownNamespaces(
    merged: Record<string, string>,
    knownNamespaces: string[],
  ): Map<string, Record<string, string>> {
    const sep = NamespaceMergeService.SEPARATOR;
    const sorted = [...knownNamespaces].sort((a, b) => b.length - a.length);
    const result = new Map<string, Record<string, string>>();

    for (const [key, value] of Object.entries(merged)) {
      let matched = false;
      for (const ns of sorted) {
        const prefix = `${ns}${sep}`;
        if (key.startsWith(prefix)) {
          if (!result.has(ns)) result.set(ns, {});
          result.get(ns)![key.slice(prefix.length)] = value;
          matched = true;
          break;
        }
      }
      if (!matched) {
        if (!result.has('_default')) result.set('_default', {});
        result.get('_default')![key] = value;
      }
    }

    return result;
  }

  /**
   * Create a ZIP archive with namespace-per-file structure: {locale}/{namespace}.json
   */
  private async createNamespaceZipArchive(
    namespaceLanguageFiles: Map<string, Map<string, Buffer>>,
    fileExt: string = '.json',
  ): Promise<Buffer> {
    return new Promise((resolve, reject) => {
      const chunks: Buffer[] = [];
      const archive = archiver('zip', { zlib: { level: 9 } });

      archive.on('data', (chunk: Buffer) => chunks.push(chunk));
      archive.on('end', () => resolve(Buffer.concat(chunks)));
      archive.on('error', reject);

      for (const [lang, nsFiles] of namespaceLanguageFiles) {
        for (const [ns, content] of nsFiles) {
          archive.append(Readable.from(content), {
            name: `${lang}/${ns}${fileExt}`,
          });
        }
      }

      void archive.finalize();
    });
  }

  /**
   * Flatten a nested object into dot-notation key-value pairs.
   * { a: { b: 'hello' } } → { 'a.b': 'hello' }
   * Used to match source JSON keys against the flat translation keys in the DB.
   */
  private static flattenObject(
    obj: Record<string, unknown>,
    prefix = '',
  ): Record<string, string> {
    const result: Record<string, string> = {};

    for (const [key, value] of Object.entries(obj)) {
      const fullKey = prefix ? `${prefix}.${key}` : key;

      if (typeof value === 'string') {
        result[fullKey] = value;
      } else if (
        typeof value === 'object' &&
        value !== null &&
        !Array.isArray(value)
      ) {
        const nested = ZipService.flattenObject(
          value as Record<string, unknown>,
          fullKey,
        );
        Object.assign(result, nested);
      } else if (value !== null && value !== undefined) {
        result[fullKey] = String(value);
      }
    }

    return result;
  }

  /**
   * Unflatten dot-notation keys back into a nested object.
   * Used for next-intl single-file output.
   */
  private unflattenKeys(flat: Record<string, string>): Record<string, unknown> {
    const result: Record<string, unknown> = {};

    for (const [key, value] of Object.entries(flat)) {
      const parts = key.split('.');
      let current = result;

      for (let i = 0; i < parts.length - 1; i++) {
        const part = parts[i];
        if (typeof current[part] !== 'object' || current[part] === null) {
          current[part] = {};
        }
        current = current[part] as Record<string, unknown>;
      }

      current[parts[parts.length - 1]] = value;
    }

    return result;
  }

  /**
   * Download a file from Supabase Storage.
   */
  private async downloadFile(
    supabase: SupabaseClient,
    filePath: string,
  ): Promise<Buffer> {
    const { data, error } = await supabase.storage
      .from(STORAGE.USER_UPLOAD_BUCKET)
      .download(filePath);

    if (error) {
      throw new Error(`Failed to download ${filePath}: ${error.message}`);
    }
    if (!data) {
      throw new Error(`No data returned for ${filePath}`);
    }

    const arrayBuffer = await data.arrayBuffer();
    return Buffer.from(arrayBuffer);
  }

  /**
   * Upload a file to Supabase Storage (ready_pack bucket).
   */
  private async uploadFile(
    supabase: SupabaseClient,
    filePath: string,
    content: Buffer,
    contentType: string,
  ): Promise<void> {
    const { error } = await supabase.storage
      .from(STORAGE.READY_PACK_BUCKET)
      .upload(filePath, content, {
        contentType,
        upsert: true, // Overwrite if exists
      });

    if (error) {
      throw new Error(`Failed to upload ${filePath}: ${error.message}`);
    }
  }

  /**
   * Create Supabase client with service role key.
   */
  private createSupabaseClient(): SupabaseClient {
    const supabaseUrl = this.configService.getOrThrow('file.supabaseUrl', {
      infer: true,
    });
    const supabaseServiceRoleKey = this.configService.getOrThrow(
      'file.supabaseServiceRoleKey',
      { infer: true },
    );

    return createClient(supabaseUrl, supabaseServiceRoleKey);
  }

  /**
   * Fetch ZIP file size from Supabase Storage.
   *
   * @param orderUUID - The order UUID
   * @returns File size in bytes
   */
  async getZipFileSize(orderUUID: string): Promise<number> {
    const supabase = this.createSupabaseClient();
    const zipPath = getZipFilePath(orderUUID);

    const { data, error } = await supabase.storage
      .from(STORAGE.READY_PACK_BUCKET)
      .info(zipPath);

    if (error) {
      throw new Error(`Failed to fetch ZIP file info: ${error.message}`);
    }

    const candidateSize =
      data?.size ??
      data?.metadata?.size ??
      data?.metadata?.contentLength ??
      data?.metadata?.['content-length'];

    if (typeof candidateSize === 'number' && Number.isFinite(candidateSize)) {
      return candidateSize;
    }

    if (typeof candidateSize === 'string') {
      const parsedSize = Number(candidateSize);
      if (Number.isFinite(parsedSize)) {
        return parsedSize;
      }
    }

    throw new Error('ZIP file size unavailable');
  }

  /**
   * Generate a signed URL for downloading a ZIP file.
   *
   * @param orderUUID - The order UUID
   * @param expiresInSeconds - URL expiry time (default 1 hour)
   * @returns Signed download URL
   */
  async getSignedDownloadUrl(
    orderUUID: string,
    expiresInSeconds: number = 3600,
  ): Promise<string> {
    const supabase = this.createSupabaseClient();
    const zipPath = getZipFilePath(orderUUID);

    const { data, error } = await supabase.storage
      .from(STORAGE.READY_PACK_BUCKET)
      .createSignedUrl(zipPath, expiresInSeconds);

    if (error) {
      throw new Error(`Failed to create signed URL: ${error.message}`);
    }
    if (!data?.signedUrl) {
      throw new Error('No signed URL returned');
    }

    return data.signedUrl;
  }
}
