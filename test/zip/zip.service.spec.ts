import { beforeEach, describe, it, expect, vi } from 'vitest';
import { Test, TestingModule } from '@nestjs/testing';
import { ConfigService } from '@nestjs/config';
import { ZipService } from '../../src/zip/zip.service';
import { TRANSLATION_REPOSITORY } from '../../src/translations/infrastructure/persistence/translation.repository';
import { OutputStructure } from '../../src/orders/domain/output-structure.enum';
import { FormatType } from '../../src/orders/domain/format-type.enum';
import { FileFormat } from '../../src/orders/domain/file-format.enum';

/* ------------------------------------------------------------------ */
/*  Supabase mock                                                      */
/* ------------------------------------------------------------------ */
const mockDownload = vi.fn();
const mockUpload = vi.fn();
const mockInfo = vi.fn();
const mockCreateSignedUrl = vi.fn();
// eslint-disable-next-line @typescript-eslint/no-unused-vars
const mockFrom = vi.fn((_bucket: string) => ({
  download: mockDownload,
  upload: mockUpload,
  info: mockInfo,
  createSignedUrl: mockCreateSignedUrl,
}));

vi.mock('@supabase/supabase-js', () => ({
  createClient: vi.fn(() => ({
    storage: { from: mockFrom },
  })),
}));

/* ------------------------------------------------------------------ */
/*  archiver mock                                                      */
/* ------------------------------------------------------------------ */
const mockArchiveOn = vi.fn();
const mockArchiveAppend = vi.fn();
const mockArchiveFinalize = vi.fn();

vi.mock('archiver', () => ({
  default: vi.fn(() => ({
    on: mockArchiveOn,
    append: mockArchiveAppend,
    finalize: mockArchiveFinalize,
  })),
}));

describe('ZipService', () => {
  let service: ZipService;

  const mockTranslationRepository = {
    findOrderTranslationsByOrderUUID: vi.fn(),
  };

  const mockConfigService = {
    get: vi.fn(),
    getOrThrow: vi.fn((key: string) => {
      if (key === 'file.supabaseUrl') return 'https://test.supabase.co';
      if (key === 'file.supabaseServiceRoleKey') return 'test-key';
      if (key === 'google.clientId') return 'test-client-id';
      return '';
    }),
  };

  beforeEach(async () => {
    vi.clearAllMocks();

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        ZipService,
        {
          provide: TRANSLATION_REPOSITORY,
          useValue: mockTranslationRepository,
        },
        { provide: ConfigService, useValue: mockConfigService },
      ],
    }).compile();

    service = module.get<ZipService>(ZipService);

    // Default archiver mock: simulate data + end events on `on`
    mockArchiveOn.mockImplementation(
      (event: string, handler: (...args: unknown[]) => void) => {
        if (event === 'data') {
          // We'll push a small buffer
          setTimeout(() => handler(Buffer.from('zipdata')), 0);
        }
        if (event === 'end') {
          setTimeout(() => handler(), 5);
        }
      },
    );

    // Default upload success
    mockUpload.mockResolvedValue({ error: null });
  });

  /* ================================================================ */
  /*  generateZip                                                      */
  /* ================================================================ */
  describe('generateZip', () => {
    const orderUUID = 'test-uuid-123';
    const targetLanguages = ['de', 'fr'];
    const sourceLanguage = 'en';

    const sourceContent = JSON.stringify({
      greeting: { message: 'Hello', description: 'A greeting' },
      farewell: { message: 'Goodbye' },
    });

    beforeEach(() => {
      mockDownload.mockResolvedValue({
        data: new Blob([sourceContent]),
        error: null,
      });

      mockTranslationRepository.findOrderTranslationsByOrderUUID.mockResolvedValue(
        [
          {
            language: 'de',
            messageKey: 'greeting',
            isTranslated: true,
            translationCache: { translations: { de: 'Hallo' } },
          },
          {
            language: 'de',
            messageKey: 'farewell',
            isTranslated: true,
            translationCache: { translations: { de: 'Auf Wiedersehen' } },
          },
          {
            language: 'fr',
            messageKey: 'greeting',
            isTranslated: true,
            translationCache: { translations: { fr: 'Bonjour' } },
          },
          {
            language: 'fr',
            messageKey: 'farewell',
            isTranslated: true,
            translationCache: { translations: { fr: 'Au revoir' } },
          },
        ],
      );
    });

    it('should generate ZIP with LOCALE_FOLDERS structure (default for Chrome)', async () => {
      const result = await service.generateZip(
        orderUUID,
        targetLanguages,
        sourceLanguage,
      );

      expect(result).toEqual({
        zipPath: `${orderUUID}/localepack.zip`,
        fileSize: expect.any(Number),
        languages: [sourceLanguage, ...targetLanguages],
      });

      // Should download from user_upload bucket
      expect(mockFrom).toHaveBeenCalledWith('user_upload');
      // Should upload language files + ZIP to ready_pack bucket
      expect(mockFrom).toHaveBeenCalledWith('ready_pack');
    });

    it('should generate ZIP with SINGLE_FILE structure', async () => {
      const result = await service.generateZip(
        orderUUID,
        targetLanguages,
        sourceLanguage,
        OutputStructure.SINGLE_FILE,
      );

      expect(result.languages).toEqual([sourceLanguage, ...targetLanguages]);
      expect(result.zipPath).toBe(`${orderUUID}/localepack.zip`);
    });

    it('should default to SINGLE_FILE when formatType is not CHROME', async () => {
      const result = await service.generateZip(
        orderUUID,
        targetLanguages,
        sourceLanguage,
        null,
        FormatType.NEXT_INTL,
      );

      expect(result.languages).toEqual([sourceLanguage, ...targetLanguages]);
    });

    it('should default to LOCALE_FOLDERS when formatType is CHROME', async () => {
      const result = await service.generateZip(
        orderUUID,
        targetLanguages,
        sourceLanguage,
        null,
        FormatType.CHROME,
      );

      expect(result.languages).toEqual([sourceLanguage, ...targetLanguages]);
    });

    it('should throw when download fails', async () => {
      mockDownload.mockResolvedValue({
        data: null,
        error: { message: 'Not found' },
      });

      await expect(
        service.generateZip(orderUUID, targetLanguages, sourceLanguage),
      ).rejects.toThrow('Failed to download');
    });

    it('should throw when download returns no data', async () => {
      mockDownload.mockResolvedValue({ data: null, error: null });

      await expect(
        service.generateZip(orderUUID, targetLanguages, sourceLanguage),
      ).rejects.toThrow('No data returned');
    });

    it('should throw when upload fails', async () => {
      mockUpload.mockResolvedValue({
        error: { message: 'Upload error' },
      });

      await expect(
        service.generateZip(orderUUID, targetLanguages, sourceLanguage),
      ).rejects.toThrow('Failed to upload');
    });

    it('should include source language in the ZIP', async () => {
      const result = await service.generateZip(
        orderUUID,
        targetLanguages,
        sourceLanguage,
      );

      // Must include source language ('en') plus all target languages
      expect(result.languages).toContain(sourceLanguage);
      expect(result.languages).toHaveLength(3); // en, de, fr

      // Should upload 3 language files + 1 ZIP = 4 uploads
      expect(mockUpload).toHaveBeenCalledTimes(4);
    });

    it('should not duplicate source language when it is already in targetLanguages', async () => {
      const targetLangsWithSource = ['en', 'de', 'fr'];

      const result = await service.generateZip(
        orderUUID,
        targetLangsWithSource,
        sourceLanguage,
      );

      // 'en' should appear only once
      expect(result.languages).toEqual(['en', 'de', 'fr']);
      expect(result.languages.filter((l: string) => l === 'en')).toHaveLength(
        1,
      );

      // Should upload 3 language files + 1 ZIP = 4 uploads (not 5)
      expect(mockUpload).toHaveBeenCalledTimes(4);
    });

    it('should use original source messages for the source language file', async () => {
      await service.generateZip(orderUUID, targetLanguages, sourceLanguage);

      // archiver.append should be called for en, de, fr (3 times)
      expect(mockArchiveAppend).toHaveBeenCalledTimes(3);
    });

    it('should handle untranslated messages by falling back to source', async () => {
      mockTranslationRepository.findOrderTranslationsByOrderUUID.mockResolvedValue(
        [
          {
            language: 'de',
            messageKey: 'greeting',
            isTranslated: false,
            translationCache: null,
          },
        ],
      );

      // Should not throw — falls back to source message
      const result = await service.generateZip(
        orderUUID,
        targetLanguages,
        sourceLanguage,
      );

      expect(result.languages).toEqual([sourceLanguage, ...targetLanguages]);
    });

    /* ============================================================== */
    /*  outputStructure — file path verification                       */
    /* ============================================================== */
    describe('outputStructure file paths', () => {
      it('should use {lang}.json archive entries for SINGLE_FILE', async () => {
        await service.generateZip(
          orderUUID,
          targetLanguages,
          sourceLanguage,
          OutputStructure.SINGLE_FILE,
        );

        const archivePaths = mockArchiveAppend.mock.calls.map(
          (call: unknown[]) => (call[1] as { name: string }).name,
        );
        expect(archivePaths).toContain('en.json');
        expect(archivePaths).toContain('de.json');
        expect(archivePaths).toContain('fr.json');
        expect(archivePaths).not.toContain(expect.stringContaining('_locales'));
      });

      it('should upload to {orderUUID}/{lang}.json paths for SINGLE_FILE', async () => {
        await service.generateZip(
          orderUUID,
          targetLanguages,
          sourceLanguage,
          OutputStructure.SINGLE_FILE,
        );

        const uploadPaths = mockUpload.mock.calls.map(
          (call: unknown[]) => call[0] as string,
        );
        expect(uploadPaths).toContain(`${orderUUID}/en.json`);
        expect(uploadPaths).toContain(`${orderUUID}/de.json`);
        expect(uploadPaths).toContain(`${orderUUID}/fr.json`);
        expect(uploadPaths).toContain(`${orderUUID}/localepack.zip`);
      });

      it('should use _locales/{lang}/messages.json archive entries for LOCALE_FOLDERS', async () => {
        await service.generateZip(
          orderUUID,
          targetLanguages,
          sourceLanguage,
          OutputStructure.LOCALE_FOLDERS,
        );

        const archivePaths = mockArchiveAppend.mock.calls.map(
          (call: unknown[]) => (call[1] as { name: string }).name,
        );
        expect(archivePaths).toContain('_locales/en/messages.json');
        expect(archivePaths).toContain('_locales/de/messages.json');
        expect(archivePaths).toContain('_locales/fr/messages.json');
      });

      it('should upload to {orderUUID}/_locales/{lang}/messages.json paths for LOCALE_FOLDERS', async () => {
        await service.generateZip(
          orderUUID,
          targetLanguages,
          sourceLanguage,
          OutputStructure.LOCALE_FOLDERS,
        );

        const uploadPaths = mockUpload.mock.calls.map(
          (call: unknown[]) => call[0] as string,
        );
        expect(uploadPaths).toContain(`${orderUUID}/_locales/en/messages.json`);
        expect(uploadPaths).toContain(`${orderUUID}/_locales/de/messages.json`);
        expect(uploadPaths).toContain(`${orderUUID}/_locales/fr/messages.json`);
        expect(uploadPaths).toContain(`${orderUUID}/localepack.zip`);
      });

      it('should default to SINGLE_FILE paths for NEXT_INTL format', async () => {
        await service.generateZip(
          orderUUID,
          targetLanguages,
          sourceLanguage,
          null,
          FormatType.NEXT_INTL,
        );

        const archivePaths = mockArchiveAppend.mock.calls.map(
          (call: unknown[]) => (call[1] as { name: string }).name,
        );
        expect(archivePaths).toContain('en.json');
        expect(archivePaths).toContain('de.json');
        expect(archivePaths).toContain('fr.json');
      });

      it('should default to LOCALE_FOLDERS paths for CHROME format', async () => {
        await service.generateZip(
          orderUUID,
          targetLanguages,
          sourceLanguage,
          null,
          FormatType.CHROME,
        );

        const archivePaths = mockArchiveAppend.mock.calls.map(
          (call: unknown[]) => (call[1] as { name: string }).name,
        );
        expect(archivePaths).toContain('_locales/en/messages.json');
        expect(archivePaths).toContain('_locales/de/messages.json');
        expect(archivePaths).toContain('_locales/fr/messages.json');
      });

      it('should override formatType default when explicit outputStructure is set', async () => {
        // Chrome format but explicitly SINGLE_FILE
        await service.generateZip(
          orderUUID,
          targetLanguages,
          sourceLanguage,
          OutputStructure.SINGLE_FILE,
          FormatType.CHROME,
        );

        const archivePaths = mockArchiveAppend.mock.calls.map(
          (call: unknown[]) => (call[1] as { name: string }).name,
        );
        // Should use SINGLE_FILE despite Chrome format
        expect(archivePaths).toContain('en.json');
        expect(archivePaths).toContain('de.json');
        expect(archivePaths).not.toContain(expect.stringContaining('_locales'));
      });

      it('should produce flat/nested JSON for SINGLE_FILE (no Chrome wrapper)', async () => {
        await service.generateZip(
          orderUUID,
          targetLanguages,
          sourceLanguage,
          OutputStructure.SINGLE_FILE,
          FormatType.NEXT_INTL,
        );

        // The first arg to archive.append is the Readable stream content
        // Verify 3 files appended (en, de, fr) with .json extension
        expect(mockArchiveAppend).toHaveBeenCalledTimes(3);
        const allPaths = mockArchiveAppend.mock.calls.map(
          (call: unknown[]) => (call[1] as { name: string }).name,
        );
        for (const path of allPaths) {
          expect(path).toMatch(/^[a-z]{2}\.json$/);
        }
      });

      it('should flatten nested source JSON and match dot-notation translation keys for SINGLE_FILE', async () => {
        // Simulate a Next.js nested source file
        const nestedSource = JSON.stringify({
          passwordGenerator: {
            title: 'Password Generator',
            length: 'Length',
          },
          imageConverter: {
            title: 'Image Converter',
          },
        });

        mockDownload.mockResolvedValue({
          data: new Blob([nestedSource]),
          error: null,
        });

        // Translations stored with dot-notation keys (as in DB)
        mockTranslationRepository.findOrderTranslationsByOrderUUID.mockResolvedValue(
          [
            {
              language: 'de',
              messageKey: 'passwordGenerator.title',
              isTranslated: true,
              translationCache: {
                translations: { de: 'Passwort-Generator' },
              },
            },
            {
              language: 'de',
              messageKey: 'passwordGenerator.length',
              isTranslated: true,
              translationCache: { translations: { de: 'Länge' } },
            },
            {
              language: 'de',
              messageKey: 'imageConverter.title',
              isTranslated: true,
              translationCache: { translations: { de: 'Bildkonverter' } },
            },
          ],
        );

        await service.generateZip(
          orderUUID,
          ['de'],
          sourceLanguage,
          OutputStructure.SINGLE_FILE,
          FormatType.NEXT_INTL,
        );

        // Verify archive.append was called for en.json and de.json
        expect(mockArchiveAppend).toHaveBeenCalledTimes(2);

        // Extract the Buffer content for each appended file
        const appendedFiles = mockArchiveAppend.mock.calls.map(
          (call: unknown[]) => {
            const readable = call[0] as { read: () => Buffer };
            const name = (call[1] as { name: string }).name;
            // Read all chunks from the readable stream
            const chunks: Buffer[] = [];
            let chunk: Buffer | null;
            while ((chunk = readable.read()) !== null) {
              chunks.push(chunk);
            }
            const content = Buffer.concat(chunks).toString('utf-8');
            return { name, content: content ? JSON.parse(content) : null };
          },
        );

        const deFile = appendedFiles.find(
          (f: { name: string }) => f.name === 'de.json',
        );
        expect(deFile).toBeDefined();
        // The output should be nested (unflattened), NOT flat dot-notation
        expect(deFile!.content).toEqual({
          passwordGenerator: {
            title: 'Passwort-Generator',
            length: 'Länge',
          },
          imageConverter: {
            title: 'Bildkonverter',
          },
        });

        const enFile = appendedFiles.find(
          (f: { name: string }) => f.name === 'en.json',
        );
        expect(enFile).toBeDefined();
        // Source language should keep original values
        expect(enFile!.content).toEqual({
          passwordGenerator: {
            title: 'Password Generator',
            length: 'Length',
          },
          imageConverter: {
            title: 'Image Converter',
          },
        });
      });

      it('should produce Chrome-wrapped JSON for LOCALE_FOLDERS', async () => {
        await service.generateZip(
          orderUUID,
          targetLanguages,
          sourceLanguage,
          OutputStructure.LOCALE_FOLDERS,
          FormatType.CHROME,
        );

        expect(mockArchiveAppend).toHaveBeenCalledTimes(3);
        const allPaths = mockArchiveAppend.mock.calls.map(
          (call: unknown[]) => (call[1] as { name: string }).name,
        );
        for (const path of allPaths) {
          expect(path).toMatch(/^_locales\/[a-z]{2}\/messages\.json$/);
        }
      });
    });

    describe('NAMESPACE_FILES output structure', () => {
      it('should generate ZIP with NAMESPACE_FILES structure', async () => {
        const nsSource = JSON.stringify({
          'common::greeting': 'Hello',
          'auth::login': 'Log in',
        });

        mockDownload.mockResolvedValue({
          data: new Blob([nsSource]),
          error: null,
        });

        mockTranslationRepository.findOrderTranslationsByOrderUUID.mockResolvedValue(
          [
            {
              language: 'de',
              messageKey: 'common::greeting',
              isTranslated: true,
              translationCache: { translations: { de: 'Hallo' } },
            },
            {
              language: 'de',
              messageKey: 'auth::login',
              isTranslated: true,
              translationCache: { translations: { de: 'Anmelden' } },
            },
            {
              language: 'fr',
              messageKey: 'common::greeting',
              isTranslated: true,
              translationCache: { translations: { fr: 'Bonjour' } },
            },
            {
              language: 'fr',
              messageKey: 'auth::login',
              isTranslated: true,
              translationCache: { translations: { fr: 'Connexion' } },
            },
          ],
        );

        const result = await service.generateZip(
          orderUUID,
          targetLanguages,
          sourceLanguage,
          OutputStructure.NAMESPACE_FILES,
          FormatType.I18NEXT,
          ['common', 'auth'],
        );

        expect(result).toEqual({
          zipPath: `${orderUUID}/localepack.zip`,
          fileSize: expect.any(Number),
          languages: [sourceLanguage, ...targetLanguages],
        });

        const archivePaths = mockArchiveAppend.mock.calls.map(
          (call: unknown[]) => (call[1] as { name: string }).name,
        );
        expect(archivePaths).toEqual(
          expect.arrayContaining([
            'en/common.json',
            'en/auth.json',
            'de/common.json',
            'de/auth.json',
            'fr/common.json',
            'fr/auth.json',
          ]),
        );
        expect(archivePaths).toHaveLength(6);
        expect(mockUpload).toHaveBeenCalledTimes(7);
      });

      it('should fall back to SINGLE_FILE when NAMESPACE_FILES has no namespaces', async () => {
        const result = await service.generateZip(
          orderUUID,
          targetLanguages,
          sourceLanguage,
          OutputStructure.NAMESPACE_FILES,
          FormatType.I18NEXT,
          null,
        );

        expect(result.zipPath).toBe(`${orderUUID}/localepack.zip`);
        expect(result.languages).toEqual([sourceLanguage, ...targetLanguages]);

        const archivePaths = mockArchiveAppend.mock.calls.map(
          (call: unknown[]) => (call[1] as { name: string }).name,
        );
        expect(archivePaths).toEqual(
          expect.arrayContaining(['en.json', 'de.json', 'fr.json']),
        );
        expect(archivePaths).toHaveLength(3);
      });
    });

    describe('YAML output (fileFormat)', () => {
      const orderUUID = 'test-uuid-yaml';
      const targetLanguages = ['de'];
      const sourceLanguage = 'en';

      beforeEach(() => {
        const sourceContent = JSON.stringify({
          greeting: 'Hello',
          farewell: 'Goodbye',
        });

        mockDownload.mockResolvedValue({
          data: new Blob([sourceContent]),
          error: null,
        });

        mockTranslationRepository.findOrderTranslationsByOrderUUID.mockResolvedValue(
          [
            {
              language: 'de',
              messageKey: 'greeting',
              isTranslated: true,
              translationCache: { translations: { de: 'Hallo' } },
            },
            {
              language: 'de',
              messageKey: 'farewell',
              isTranslated: true,
              translationCache: { translations: { de: 'Auf Wiedersehen' } },
            },
          ],
        );
      });

      it('should use .yml file extensions when fileFormat is YAML', async () => {
        await service.generateZip(
          orderUUID,
          targetLanguages,
          sourceLanguage,
          OutputStructure.SINGLE_FILE,
          FormatType.VUE_I18N,
          null,
          FileFormat.YAML,
        );

        const archivePaths = mockArchiveAppend.mock.calls.map(
          (call: unknown[]) => (call[1] as { name: string }).name,
        );
        expect(archivePaths).toContain('en.yml');
        expect(archivePaths).toContain('de.yml');
        expect(archivePaths).not.toContain(expect.stringContaining('.json'));
      });

      it('should upload to {orderUUID}/{lang}.yml paths for YAML', async () => {
        await service.generateZip(
          orderUUID,
          targetLanguages,
          sourceLanguage,
          OutputStructure.SINGLE_FILE,
          FormatType.VUE_I18N,
          null,
          FileFormat.YAML,
        );

        const uploadPaths = mockUpload.mock.calls.map(
          (call: unknown[]) => call[0] as string,
        );
        expect(uploadPaths).toContain(`${orderUUID}/en.yml`);
        expect(uploadPaths).toContain(`${orderUUID}/de.yml`);
      });

      it('should use .json file extensions when fileFormat is JSON', async () => {
        await service.generateZip(
          orderUUID,
          targetLanguages,
          sourceLanguage,
          OutputStructure.SINGLE_FILE,
          FormatType.VUE_I18N,
          null,
          FileFormat.JSON,
        );

        const archivePaths = mockArchiveAppend.mock.calls.map(
          (call: unknown[]) => (call[1] as { name: string }).name,
        );
        expect(archivePaths).toContain('en.json');
        expect(archivePaths).toContain('de.json');
      });

      it('should default to .json when fileFormat is null', async () => {
        await service.generateZip(
          orderUUID,
          targetLanguages,
          sourceLanguage,
          OutputStructure.SINGLE_FILE,
          FormatType.VUE_I18N,
          null,
          null,
        );

        const archivePaths = mockArchiveAppend.mock.calls.map(
          (call: unknown[]) => (call[1] as { name: string }).name,
        );
        expect(archivePaths).toContain('en.json');
        expect(archivePaths).toContain('de.json');
      });

      it('should default to SINGLE_FILE paths for VUE_I18N format', async () => {
        await service.generateZip(
          orderUUID,
          targetLanguages,
          sourceLanguage,
          null,
          FormatType.VUE_I18N,
        );

        const archivePaths = mockArchiveAppend.mock.calls.map(
          (call: unknown[]) => (call[1] as { name: string }).name,
        );
        expect(archivePaths).toContain('en.json');
        expect(archivePaths).toContain('de.json');
      });
    });
  });

  /* ================================================================ */
  /*  getZipFileSize                                                   */
  /* ================================================================ */
  describe('getZipFileSize', () => {
    const orderUUID = 'test-uuid-456';

    it('should return size from data.size (number)', async () => {
      mockInfo.mockResolvedValue({
        data: { size: 12345, metadata: {} },
        error: null,
      });

      const size = await service.getZipFileSize(orderUUID);
      expect(size).toBe(12345);
    });

    it('should fall back to metadata.size', async () => {
      mockInfo.mockResolvedValue({
        data: { size: undefined, metadata: { size: 9876 } },
        error: null,
      });

      const size = await service.getZipFileSize(orderUUID);
      expect(size).toBe(9876);
    });

    it('should fall back to metadata.contentLength', async () => {
      mockInfo.mockResolvedValue({
        data: {
          size: undefined,
          metadata: { size: undefined, contentLength: 5555 },
        },
        error: null,
      });

      const size = await service.getZipFileSize(orderUUID);
      expect(size).toBe(5555);
    });

    it('should parse string size', async () => {
      mockInfo.mockResolvedValue({
        data: {
          size: undefined,
          metadata: { 'content-length': '7777' },
        },
        error: null,
      });

      const size = await service.getZipFileSize(orderUUID);
      expect(size).toBe(7777);
    });

    it('should throw when info returns error', async () => {
      mockInfo.mockResolvedValue({
        data: null,
        error: { message: 'Not found' },
      });

      await expect(service.getZipFileSize(orderUUID)).rejects.toThrow(
        'Failed to fetch ZIP file info',
      );
    });

    it('should throw when size is unavailable', async () => {
      mockInfo.mockResolvedValue({
        data: { size: undefined, metadata: {} },
        error: null,
      });

      await expect(service.getZipFileSize(orderUUID)).rejects.toThrow(
        'ZIP file size unavailable',
      );
    });
  });

  /* ================================================================ */
  /*  getSignedDownloadUrl                                             */
  /* ================================================================ */
  describe('getSignedDownloadUrl', () => {
    const orderUUID = 'test-uuid-789';

    it('should return signed URL', async () => {
      mockCreateSignedUrl.mockResolvedValue({
        data: { signedUrl: 'https://signed.url/download' },
        error: null,
      });

      const url = await service.getSignedDownloadUrl(orderUUID);
      expect(url).toBe('https://signed.url/download');
      expect(mockCreateSignedUrl).toHaveBeenCalledWith(
        `${orderUUID}/localepack.zip`,
        3600,
      );
    });

    it('should use custom expiry', async () => {
      mockCreateSignedUrl.mockResolvedValue({
        data: { signedUrl: 'https://signed.url/download' },
        error: null,
      });

      await service.getSignedDownloadUrl(orderUUID, 7200);
      expect(mockCreateSignedUrl).toHaveBeenCalledWith(
        `${orderUUID}/localepack.zip`,
        7200,
      );
    });

    it('should throw when createSignedUrl returns error', async () => {
      mockCreateSignedUrl.mockResolvedValue({
        data: null,
        error: { message: 'Auth error' },
      });

      await expect(service.getSignedDownloadUrl(orderUUID)).rejects.toThrow(
        'Failed to create signed URL',
      );
    });

    it('should throw when no signedUrl in response', async () => {
      mockCreateSignedUrl.mockResolvedValue({
        data: { signedUrl: null },
        error: null,
      });

      await expect(service.getSignedDownloadUrl(orderUUID)).rejects.toThrow(
        'No signed URL returned',
      );
    });
  });
});
