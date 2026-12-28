import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import OpenAI from 'openai';
import { AllConfigType } from '../config/config.type';
import { getLanguageName } from './constants/language-names.constant';
import { getFormatConfig, PromptStyle } from '../orders/domain/format-config';
import { DEFAULT_MODEL } from '../orders/constants/pricing.constants';

/**
 * Message structure for Chrome extension messages.json
 */
export interface ChromeMessage {
  message: string;
  description?: string;
  placeholders?: Record<
    string,
    {
      content: string;
      example?: string;
    }
  >;
}

/**
 * Parameters for batch translation
 */
export interface TranslateBatchParams {
  /** Record of key -> ChromeMessage to translate */
  content: Record<string, ChromeMessage>;
  /** ISO 639-1 source language code */
  sourceLanguage: string;
  /** ISO 639-1 target language code */
  targetLanguage: string;
  /** Optional app/extension/project name used for name-handling guidance */
  extensionName?: string | null;
  /** Whether to translate/adapt the app name (false = keep it verbatim). Defaults to true. */
  translateExtensionName?: boolean;
  /** Format type for format-specific system prompts */
  formatType?: string;
  /** Enforce stricter non-English output when retrying unchanged values */
  strictNonEnglish?: boolean;
}

/**
 * OpenAI service for translation and language detection.
 *
 * Features:
 * - Batch translation of Chrome extension messages.json content
 * - Language detection
 * - Translation to English (for cache hashing)
 * - Placeholder preservation validation
 * - Retry logic with exponential backoff
 */
@Injectable()
export class OpenAIService {
  private readonly logger = new Logger(OpenAIService.name);
  private readonly openai: OpenAI;
  private readonly model: string;
  private readonly maxRetries: number;
  private readonly retryDelay: number;

  constructor(private readonly configService: ConfigService<AllConfigType>) {
    const apiKey = this.configService.get('openai.apiKey', { infer: true });
    this.model =
      this.configService.get('openai.model', { infer: true }) || DEFAULT_MODEL;
    this.maxRetries =
      this.configService.get('openai.maxRetries', { infer: true }) || 3;
    this.retryDelay =
      this.configService.get('openai.retryDelay', { infer: true }) || 1000;

    this.openai = new OpenAI({
      apiKey,
    });
  }

  /**
   * Translate a batch of Chrome extension messages.
   *
   * @param params - Translation parameters
   * @returns Translated messages with same structure as input
   */
  async translateBatch(
    params: TranslateBatchParams,
  ): Promise<Record<string, ChromeMessage>> {
    const {
      content,
      sourceLanguage,
      targetLanguage,
      extensionName,
      translateExtensionName = true,
      formatType,
      strictNonEnglish = false,
    } = params;

    if (Object.keys(content).length === 0) {
      return {};
    }

    const systemPrompt = this.buildSystemPrompt(
      targetLanguage,
      extensionName,
      formatType,
      strictNonEnglish,
      translateExtensionName,
    );
    const userPrompt = this.buildUserPrompt(
      content,
      sourceLanguage,
      formatType,
    );

    const response = await this.callWithRetry(async () => {
      return this.openai.chat.completions.create({
        model: this.model,
        messages: [
          { role: 'system', content: systemPrompt },
          { role: 'user', content: userPrompt },
        ],
        response_format: { type: 'json_object' },
        temperature: 0.3,
      });
    });

    const responseText = response.choices[0].message.content;
    if (!responseText) {
      throw new Error('Empty response from OpenAI');
    }

    let translated: Record<string, ChromeMessage>;
    try {
      translated = JSON.parse(responseText);
    } catch (error) {
      this.logger.error('Failed to parse OpenAI response as JSON', {
        responseText: responseText.substring(0, 500),
        error,
      });
      throw new Error('Invalid JSON response from OpenAI');
    }

    // Validate and fix placeholders
    this.validatePlaceholders(content, translated);

    // Restore any code-tag content the model may have translated/reformatted
    this.validateCodeTagContent(content, translated);

    return translated;
  }

  /**
   * Detect the language of a text sample.
   *
   * @param text - Text sample to analyze
   * @returns ISO 639-1 language code (e.g., "en", "fr", "de")
   */
  async detectLanguage(text: string): Promise<string> {
    if (!text || text.trim().length === 0) {
      return 'en'; // Default to English for empty text
    }

    const response = await this.callWithRetry(async () => {
      return this.openai.chat.completions.create({
        model: this.model,
        messages: [
          {
            role: 'system',
            content:
              'You are a language detection system. Respond with ONLY the ISO 639-1 language code (e.g., "en", "fr", "de", "ja"). Do not include any other text, punctuation, or explanation.',
          },
          {
            role: 'user',
            content: `Detect the language of this text and respond with only the language code:\n\n${text}`,
          },
        ],
        temperature: 0,
        max_completion_tokens: 10,
      });
    });

    const code =
      response.choices[0].message.content?.trim().toLowerCase() || 'en';

    // Validate the response is a reasonable language code (2-5 chars)
    if (/^[a-z]{2,3}(_[a-z]{2,3})?$/i.test(code)) {
      return code;
    }

    this.logger.warn(`Unexpected language detection result: ${code}`);
    return 'en';
  }

  /**
   * Translate text to English.
   * Used for generating consistent cache hashes from non-English source content.
   *
   * @param text - Text to translate
   * @param sourceLanguage - ISO 639-1 source language code
   * @returns English translation of the text
   */
  async translateToEnglish(
    text: string,
    sourceLanguage: string,
  ): Promise<string> {
    if (sourceLanguage === 'en' || !text || text.trim().length === 0) {
      return text;
    }

    const response = await this.callWithRetry(async () => {
      return this.openai.chat.completions.create({
        model: this.model,
        messages: [
          {
            role: 'system',
            content:
              'You are a translator. Translate the following text to English. Preserve any placeholders like $PLACEHOLDER$ or $1. Output ONLY the translated text with no additional explanation.',
          },
          {
            role: 'user',
            content: text,
          },
        ],
        temperature: 0.3,
      });
    });

    return response.choices[0].message.content?.trim() || text;
  }

  /**
   * Get the current model being used.
   */
  getModel(): string {
    return this.model;
  }

  /**
   * Build the system prompt for translation, dispatching on format config.
   */
  private buildSystemPrompt(
    targetLanguage: string,
    extensionName?: string | null,
    formatType?: string,
    strictNonEnglish: boolean = false,
    translateExtensionName: boolean = true,
  ): string {
    const config = getFormatConfig(formatType);
    const targetLangName = getLanguageName(targetLanguage);

    const builders: Record<PromptStyle, () => string> = {
      store_listing: () =>
        this.buildStoreListingPrompt(
          targetLangName,
          targetLanguage,
          strictNonEnglish,
        ),
      nextjs: () =>
        this.buildNextjsPrompt(
          targetLangName,
          targetLanguage,
          strictNonEnglish,
        ),
      i18next: () =>
        this.buildI18nextPrompt(
          targetLangName,
          targetLanguage,
          strictNonEnglish,
        ),
      'vue-i18n': () =>
        this.buildVueI18nPrompt(
          targetLangName,
          targetLanguage,
          strictNonEnglish,
        ),
      chrome: () =>
        this.buildChromePrompt(
          targetLangName,
          targetLanguage,
          strictNonEnglish,
        ),
    };

    // Name handling is uniform across all formats and respects the order's
    // translateExtensionName flag (false = keep the app/project name verbatim).
    return (
      builders[config.promptStyle]() +
      this.buildNameInstruction(extensionName, translateExtensionName)
    );
  }

  /**
   * Instruction appended to every system prompt describing how to handle the
   * app/extension/project name. Returns '' when no name is provided.
   */
  private buildNameInstruction(
    extensionName?: string | null,
    translate: boolean = true,
  ): string {
    if (!extensionName) return '';
    return translate
      ? `\n\nAPP NAME: The application is called "${extensionName}". Translate or adapt this name naturally for the target language wherever it appears in the values.`
      : `\n\nAPP NAME: The application is called "${extensionName}". Do NOT translate, transliterate, or alter this name — keep it exactly as written wherever it appears in the values.`;
  }

  private buildI18nextPrompt(
    targetLangName: string,
    targetLanguage: string,
    strictNonEnglish: boolean,
  ): string {
    let prompt = `You are a professional translator for i18next application UI strings.

CRITICAL RULES:
1. Output ONLY valid JSON matching the input structure exactly
2. NEVER translate {{variable}} placeholders — keep them unchanged (e.g. {{name}}, {{count}})
3. Keys ending in _one, _other, _zero, _few, _many, _two are plural variants — translate each naturally for ${targetLangName} plural rules
4. Preserve $t(keyReference) expressions unchanged — these are i18next nesting references
5. Preserve HTML and custom tags in values unchanged (<strong>, <br/>, <code>, and numbered variants like <code2>, <code3>) — translate only the human-readable text between tags, never the tag names or their attributes
6. Preserve all JSON keys exactly as provided
7. Translate only the "message" field values — do not alter keys
8. Maintain consistent tone (formal/informal) throughout
9. The output JSON must have the exact same keys as the input
10. NEVER translate or reformat the text content inside any code tag — this means <code>, as well as numbered/suffixed variants such as <code2>, <code3>, <code4>, etc. Copy everything between the opening <code...> tag and its matching closing </code...> tag verbatim: whitespace, punctuation, casing, escape sequences (e.g. \\n, \\t), and quotes must remain byte-for-byte identical. The content is literal code or technical syntax (e.g. cron expressions like <code>0 9 * * 1-5</code>, identifiers, file paths, CSV/JSON snippets) and is NOT natural language. Do not translate words that appear inside these tags (e.g. "name", "John", "Alice").
11. Keep standalone technical tokens unchanged even when they are NOT wrapped in tags: email addresses (e.g. user@example.com), URLs, file names and paths with extensions (e.g. package.json, docker-compose.yml), shell commands (e.g. docker run), and escape sequences (\\n, \\r\\n, \\t). Translate the surrounding sentence normally, but copy these tokens byte-for-byte.

Target language: ${targetLangName} (${targetLanguage})`;
    if (strictNonEnglish) {
      prompt +=
        '\n12. If source and target languages differ, do not leave full-sentence UI strings in English unless they are standardized technical terms (e.g. JSON, UUID, ISO 8601, JWT, SHA-256).';
    }
    return prompt;
  }

  private buildVueI18nPrompt(
    targetLangName: string,
    targetLanguage: string,
    strictNonEnglish: boolean,
  ): string {
    let prompt = `You are a professional translator for Vue.js application UI strings (vue-i18n).

CRITICAL RULES:
1. Output ONLY valid JSON matching the input structure exactly
2. NEVER translate {variable} placeholders — keep them unchanged (e.g. {name}, {count}, {n})
3. Preserve pipe-separated plural forms: translate each segment but keep the | separators
   Example: "no items | one item | {n} items" → translate each segment, keep | delimiters
4. Preserve @:keyReference linked locale messages unchanged
5. Preserve @.modifier:key syntax unchanged (e.g. @.upper:greeting)
6. Preserve HTML and custom tags in values unchanged (<strong>, <br/>, <code>, and numbered variants like <code2>, <code3>) — translate only the human-readable text between tags, never the tag names or their attributes
7. Preserve all JSON keys exactly as provided
8. Translate only the "message" field values — do not alter keys
9. Maintain consistent tone (formal/informal) throughout
10. The output JSON must have the exact same keys as the input
11. NEVER translate or reformat the text content inside any code tag — this means <code>, as well as numbered/suffixed variants such as <code2>, <code3>, <code4>, etc. Copy everything between the opening <code...> tag and its matching closing </code...> tag verbatim: whitespace, punctuation, casing, escape sequences (e.g. \\n, \\t), and quotes must remain byte-for-byte identical. The content is literal code or technical syntax (e.g. cron expressions like <code>0 9 * * 1-5</code>, identifiers, file paths, CSV/JSON snippets) and is NOT natural language. Do not translate words that appear inside these tags (e.g. "name", "John", "Alice").
12. Keep standalone technical tokens unchanged even when they are NOT wrapped in tags: email addresses (e.g. user@example.com), URLs, file names and paths with extensions (e.g. package.json, docker-compose.yml), shell commands (e.g. docker run), and escape sequences (\\n, \\r\\n, \\t). Translate the surrounding sentence normally, but copy these tokens byte-for-byte.

Target language: ${targetLangName} (${targetLanguage})`;
    if (strictNonEnglish) {
      prompt +=
        '\n13. If source and target languages differ, do not leave full-sentence UI strings in English unless they are standardized technical terms.';
    }
    return prompt;
  }

  private buildNextjsPrompt(
    targetLangName: string,
    targetLanguage: string,
    strictNonEnglish: boolean,
  ): string {
    let prompt = `You are a professional translator for Next.js application UI strings.

CRITICAL RULES:
1. Output ONLY valid JSON matching the input structure exactly
2. NEVER translate {variable} placeholders — keep them unchanged (e.g. {name}, {count})
3. NEVER translate {{doubleBrace}} placeholders — keep them unchanged (e.g. {{name}})
4. Preserve ICU plural/select structures exactly: {count, plural, one {# item} other {# items}}
5. Preserve all JSON keys exactly as provided
6. Maintain consistent tone (formal/informal) throughout
7. Ensure translations are natural and contextually appropriate
8. The output JSON must have the exact same keys as the input
9. Translate only the "message" field values — do not alter keys
10. PRESERVE ICU single-quote escaping exactly as-is. In ICU MessageFormat, single quotes (apostrophes) are escape characters that make braces literal. For example, '{name}' (with surrounding single quotes/apostrophes) means the literal text "{name}" — it is NOT a variable. Do NOT replace these single quotes with localized quotation marks (e.g., do not change '{name}' to „{name}" or «{name}» or "{name}"). The single-quote characters MUST remain as ASCII apostrophes around the braces. Similarly, '' (two single quotes) is a literal apostrophe — preserve it as-is.
11. Preserve HTML and custom tags in values unchanged (e.g. <strong>, <em>, <br/>, <code>, and numbered variants like <code2>, <code3>) — translate only the human-readable text between tags, never the tag names or their attributes.
12. NEVER translate or reformat the text content inside any code tag — this means <code>, as well as numbered/suffixed variants such as <code2>, <code3>, <code4>, etc. Copy everything between the opening <code...> tag and its matching closing </code...> tag verbatim: whitespace, punctuation, casing, escape sequences (e.g. \\n, \\t), and quotes must remain byte-for-byte identical. The content is literal code or technical syntax (e.g. cron expressions like <code>0 9 * * 1-5</code>, identifiers, file paths, CSV/JSON snippets) and is NOT natural language. Do not translate words that appear inside these tags (e.g. "name", "John", "Alice").
13. Keep standalone technical tokens unchanged even when they are NOT wrapped in tags: email addresses (e.g. user@example.com), URLs, file names and paths with extensions (e.g. package.json, docker-compose.yml), shell commands (e.g. docker run), and escape sequences (\\n, \\r\\n, \\t). Translate the surrounding sentence normally, but copy these tokens byte-for-byte.

Target language: ${targetLangName} (${targetLanguage})`;
    if (strictNonEnglish) {
      prompt +=
        '\n14. If source and target languages differ, do not leave full-sentence UI strings in English unless they are standardized technical terms (e.g. JSON, UUID, ISO 8601, JWT, SHA-256).';
    }
    return prompt;
  }

  private buildChromePrompt(
    targetLangName: string,
    targetLanguage: string,
    strictNonEnglish: boolean = false,
  ): string {
    let prompt = `You are a professional translator for Chrome extension UI strings.

CRITICAL RULES:
1. Output ONLY valid JSON matching the input structure exactly
2. NEVER translate placeholder tokens like $USER$, $COUNT$, $1, $2 - keep them unchanged
3. NEVER translate the "description" field - copy it exactly as provided
4. NEVER translate placeholder "content" or "example" values - copy them exactly
5. Preserve all JSON keys exactly as provided
6. Maintain consistent tone (formal/informal) throughout
7. Ensure translations are natural and contextually appropriate
8. The output JSON must have the exact same keys as the input

Target language: ${targetLangName} (${targetLanguage})`;

    if (strictNonEnglish) {
      prompt +=
        '\n9. If source and target languages differ, do not leave full-sentence UI strings in English unless they are standardized technical terms (e.g. JSON, UUID, ISO 8601, JWT, SHA-256).';
    }

    return prompt;
  }

  private buildStoreListingPrompt(
    targetLangName: string,
    targetLanguage: string,
    strictNonEnglish: boolean = false,
  ): string {
    let prompt = `You are a professional marketing translator specializing in Chrome Web Store listings.
You translate extension metadata — name, short description, and full store description — into compelling, localized marketing copy.

CONTEXT:
- "appName" is the extension name shown in Chrome Web Store and the browser toolbar (max 75 characters).
- "shortDesc" is the short promotional description below the extension name in CWS search results (max 132 characters).
- "storeDesc" is the full marketing description on the extension's CWS detail page (max 16,000 characters).

CRITICAL RULES:
1. Output ONLY valid JSON matching the input structure exactly.
2. Translate only the "message" field values — do NOT alter JSON keys, "description" fields, or "placeholders".
3. The output JSON must have the exact same keys as the input: "appName", "shortDesc", "storeDesc".
4. NEVER translate the "description" field — copy it exactly as provided.
5. Use a persuasive, professional marketing tone appropriate for an app store listing.
6. Adapt marketing copy to feel natural in ${targetLangName} — do not produce word-for-word translations.
7. Preserve all emoji characters exactly as they appear in the source text.
8. Preserve numbered lists (1️⃣, 2️⃣, etc.), bullet points, and formatting markers (newlines, dashes).
9. Keep the translated "appName" within 75 characters, "shortDesc" within 132 characters, and "storeDesc" within 16,000 characters. If a translation would exceed the limit, shorten it naturally while keeping the meaning.
10. Maintain consistent tone across all three fields.

Target language: ${targetLangName} (${targetLanguage})`;

    if (strictNonEnglish) {
      prompt +=
        '\n11. If source and target languages differ, do NOT leave any user-facing text in English unless it is a universally recognized brand name or technical term.';
    }

    return prompt;
  }

  /**
   * Build the user prompt with the content to translate.
   */
  private buildUserPrompt(
    content: Record<string, ChromeMessage>,
    sourceLanguage: string,
    formatType?: string,
  ): string {
    const sourceLangName = getLanguageName(sourceLanguage);
    const config = getFormatConfig(formatType);

    return `Translate the following ${config.userPromptLabel} content from ${sourceLangName} (${sourceLanguage}):

\`\`\`json
${JSON.stringify(content, null, 2)}
\`\`\`

Return ONLY the translated JSON with no additional text or explanation.`;
  }

  /**
   * Validate that placeholders are preserved in translations.
   * Fixes missing keys by falling back to original.
   */
  private validatePlaceholders(
    original: Record<string, ChromeMessage>,
    translated: Record<string, ChromeMessage>,
  ): void {
    // Match placeholders like $PLACEHOLDER$, $1, $COUNT$
    const placeholderRegex = /\$[A-Z0-9_]+\$/gi;

    for (const [key, value] of Object.entries(original)) {
      if (!translated[key]) {
        this.logger.warn(`Missing key in translation: ${key}`);
        translated[key] = value; // Fallback to original
        continue;
      }

      // Ensure description is preserved
      if (value.description && translated[key]) {
        translated[key].description = value.description;
      }

      // Ensure placeholders object is preserved
      if (value.placeholders && translated[key]) {
        translated[key].placeholders = value.placeholders;
      }

      // Check message placeholders
      const originalPlaceholders = value.message?.match(placeholderRegex) || [];
      const translatedPlaceholders =
        translated[key].message?.match(placeholderRegex) || [];

      for (const placeholder of originalPlaceholders) {
        if (
          !translatedPlaceholders.some(
            (p) => p.toLowerCase() === placeholder.toLowerCase(),
          )
        ) {
          this.logger.warn(
            `Missing placeholder ${placeholder} in translated key "${key}"`,
          );
          // We don't auto-fix this as it might break the translation
          // Just log the warning for monitoring
        }
      }
    }
  }

  /**
   * Guarantee that the content inside code tags survives translation byte-for-byte.
   *
   * The prompt instructs the model to copy code-tag content verbatim, but that is
   * best-effort. This pass enforces it: for every `<code...>...</code...>` segment
   * (including numbered variants like `<code2>`), the translated inner content is
   * replaced with the original inner content. Tag structure must line up
   * positionally; if the model added/removed/renamed a code tag, we log and skip
   * that key rather than risk corrupting the string.
   */
  private validateCodeTagContent(
    original: Record<string, ChromeMessage>,
    translated: Record<string, ChromeMessage>,
  ): void {
    // <code>, <code2>, ... with optional attributes, matched to their closing tag.
    const codeTagRegex = /<(code\d*)\b[^>]*>([\s\S]*?)<\/\1>/g;

    for (const [key, value] of Object.entries(original)) {
      const originalMessage = value.message;
      const translatedMessage = translated[key]?.message;
      if (!originalMessage || translatedMessage == null) {
        continue;
      }

      const originalSegments = [...originalMessage.matchAll(codeTagRegex)];
      if (originalSegments.length === 0) {
        continue;
      }

      const translatedSegments = [...translatedMessage.matchAll(codeTagRegex)];
      if (translatedSegments.length !== originalSegments.length) {
        this.logger.warn(
          `Code-tag count mismatch in key "${key}" (original ${originalSegments.length}, translated ${translatedSegments.length}); skipping code-content restore.`,
        );
        continue;
      }

      let position = 0;
      let changed = false;
      const fixed = translatedMessage.replace(
        codeTagRegex,
        (match: string, tag: string, inner: string) => {
          const [, originalTag, originalInner] = originalSegments[position++];
          if (originalTag !== tag) {
            this.logger.warn(
              `Code-tag name mismatch in key "${key}" (expected <${originalTag}>, got <${tag}>); leaving as-is.`,
            );
            return match;
          }
          if (inner !== originalInner) {
            changed = true;
            return `<${tag}>${originalInner}</${tag}>`;
          }
          return match;
        },
      );

      if (changed) {
        this.logger.warn(`Restored altered code-tag content in key "${key}".`);
        translated[key].message = fixed;
      }
    }
  }

  /**
   * Call OpenAI with retry logic and exponential backoff.
   */
  private async callWithRetry<T>(fn: () => Promise<T>): Promise<T> {
    let lastError: Error | null = null;

    for (let attempt = 1; attempt <= this.maxRetries; attempt++) {
      try {
        return await fn();
      } catch (error) {
        lastError = error as Error;
        this.logger.warn(
          `OpenAI call failed (attempt ${attempt}/${this.maxRetries}): ${lastError.message}`,
        );

        if (attempt < this.maxRetries) {
          // Exponential backoff: 1s, 2s, 4s, etc.
          const delay = this.retryDelay * Math.pow(2, attempt - 1);
          this.logger.debug(`Retrying in ${delay}ms...`);
          await this.sleep(delay);
        }
      }
    }

    throw lastError;
  }

  /**
   * Sleep for a given number of milliseconds.
   */
  private sleep(ms: number): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }
}
