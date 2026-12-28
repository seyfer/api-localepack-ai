import { Injectable } from '@nestjs/common';
import {
  parse,
  TYPE,
  type MessageFormatElement,
  type PluralElement,
  type SelectElement,
  type PluralOrSelectOption,
} from '@formatjs/icu-messageformat-parser';

export interface IcuValidationResult {
  valid: boolean;
  errors: string[];
}

type IcuBlock = PluralElement | SelectElement;

/**
 * Service for detecting and handling ICU MessageFormat strings.
 *
 * ICU format uses constructs like:
 *   {count, plural, one {# item} other {# items}}
 *   {gender, select, male {He} female {She} other {They}}
 *
 * Uses @formatjs/icu-messageformat-parser for full AST-based parsing,
 * giving accurate detection across all languages (Arabic, Slavic, Japanese,
 * etc.) and proper plural rule validation.
 */
@Injectable()
export class IcuParserService {
  /**
   * Returns true if the value contains ICU plural or select expressions.
   *
   * Simple {variable} substitutions are NOT considered ICU — only plural
   * and select blocks qualify.
   */
  hasICU(value: string): boolean {
    try {
      const ast = parse(value, { captureLocation: false });
      return this.astContainsIcu(ast);
    } catch {
      // Unparseable string — treat conservatively as no ICU
      return false;
    }
  }

  /**
   * Extract the human-readable text segments from an ICU string by walking
   * the AST and collecting all LiteralElement values.
   *
   * Returns a flat array of translatable text segments, excluding variable
   * names, ICU keywords, and '#' pound signs.
   */
  extractTextSegments(value: string): string[] {
    try {
      const ast = parse(value, { captureLocation: false });
      return this.collectLiterals(ast);
    } catch {
      return [];
    }
  }

  /**
   * Reconstruct an ICU string by replacing translated segment text.
   * The translatedSegments map goes from original segment → translated segment.
   *
   * Note: This performs simple string replacement. The primary translation
   * path sends the full ICU string to OpenAI which preserves the structure
   * itself; this method is a fallback for manual segment-level reconstruction.
   */
  reconstruct(
    original: string,
    translatedSegments: Map<string, string>,
  ): string {
    let result = original;
    for (const [originalText, translatedText] of translatedSegments) {
      result = result.replace(originalText, translatedText);
    }
    return result;
  }

  /**
   * Validate that a translated ICU string preserves the original structure.
   *
   * Checks:
   * - Both strings parse as valid ICU (AST parser, not regex)
   * - All argument/variable names are present in the translation
   * - ICU block types (plural vs select) match for each variable
   * - Plural offset values are preserved
   * - Required "other" case is present in each plural/select block
   * - All exact-match cases (=0, =1, …) from the original are preserved
   */
  validate(original: string, translated: string): IcuValidationResult {
    const errors: string[] = [];

    let originalAst: MessageFormatElement[];
    let translatedAst: MessageFormatElement[];

    try {
      originalAst = parse(original, { captureLocation: false });
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      return { valid: false, errors: [`Failed to parse original ICU: ${msg}`] };
    }

    try {
      translatedAst = parse(translated, { captureLocation: false });
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      return {
        valid: false,
        errors: [`Translated ICU is syntactically invalid: ${msg}`],
      };
    }

    this.compareElements(originalAst, translatedAst, errors);
    return { valid: errors.length === 0, errors };
  }

  /**
   * Repair ICU single-quote escaping lost during translation.
   *
   * In ICU MessageFormat, single quotes escape literal braces:
   *   '{name}' → renders as literal text "{name}", NOT a variable.
   *
   * LLMs often replace these single quotes with localized quotation marks
   * (e.g., German „{name}" or French «{name}»), which removes the ICU
   * escaping and causes runtime FORMATTING_ERROR when the app tries to
   * interpolate a variable that was never meant to be one.
   *
   * This method compares original vs translated ASTs: any {arg} that is a
   * real argument in the translation but was literal text (inside quotes) in
   * the original gets re-wrapped with ICU single quotes.
   */
  repairQuoteEscaping(
    original: string,
    translated: string,
  ): { repaired: string; fixes: string[] } {
    const fixes: string[] = [];

    let originalArgs: Set<string>;
    try {
      const ast = parse(original, { captureLocation: false });
      originalArgs = this.collectArgNames(ast);
    } catch {
      return { repaired: translated, fixes };
    }

    let translatedArgs: Set<string>;
    try {
      const ast = parse(translated, { captureLocation: false });
      translatedArgs = this.collectArgNames(ast);
    } catch {
      return { repaired: translated, fixes };
    }

    const spuriousArgs = [...translatedArgs].filter(
      (arg) => !originalArgs.has(arg),
    );

    if (spuriousArgs.length === 0) {
      return { repaired: translated, fixes };
    }

    let result = translated;
    for (const arg of spuriousArgs) {
      const escaped = arg.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const regex = new RegExp(`(?<!')\\{${escaped}\\}(?!')`, 'g');
      const before = result;
      result = result.replace(regex, `'{${arg}}'`);
      if (result !== before) {
        fixes.push(`{${arg}}`);
      }
    }

    return { repaired: result, fixes };
  }

  // ─── Private helpers ───────────────────────────────────────────────────────

  private astContainsIcu(elements: MessageFormatElement[]): boolean {
    for (const el of elements) {
      if (el.type === TYPE.plural || el.type === TYPE.select) {
        return true;
      }
      if (el.type === TYPE.tag) {
        if (this.astContainsIcu(el.children)) return true;
      }
    }
    return false;
  }

  private collectLiterals(elements: MessageFormatElement[]): string[] {
    const segments: string[] = [];
    for (const el of elements) {
      if (el.type === TYPE.literal && el.value.trim()) {
        segments.push(el.value);
      } else if (el.type === TYPE.plural || el.type === TYPE.select) {
        for (const option of Object.values<PluralOrSelectOption>(el.options)) {
          segments.push(...this.collectLiterals(option.value));
        }
      } else if (el.type === TYPE.tag) {
        segments.push(...this.collectLiterals(el.children));
      }
    }
    return segments;
  }

  private compareElements(
    original: MessageFormatElement[],
    translated: MessageFormatElement[],
    errors: string[],
  ): void {
    // 1. All argument/variable names present in original must exist in translated
    const origArgNames = this.collectArgNames(original);
    const transArgNames = this.collectArgNames(translated);
    for (const name of origArgNames) {
      if (!transArgNames.has(name)) {
        errors.push(`Missing variable {${name}} in translated string`);
      }
    }

    // 2. ICU blocks (plural/select) must match in type, offset, and required cases
    const origBlocks = this.collectIcuBlocks(original);
    const transBlocks = this.collectIcuBlocks(translated);

    for (const [varName, origBlock] of origBlocks) {
      const transBlock = transBlocks.get(varName);

      if (!transBlock) {
        errors.push(`Missing ICU block for variable {${varName}}`);
        continue;
      }

      if (transBlock.type !== origBlock.type) {
        const origTypeName =
          origBlock.type === TYPE.plural ? 'plural' : 'select';
        const transTypeName =
          transBlock.type === TYPE.plural ? 'plural' : 'select';
        errors.push(
          `ICU block type mismatch for {${varName}}: expected ${origTypeName}, got ${transTypeName}`,
        );
        continue;
      }

      // For plural: offset must be preserved (affects plural calculation)
      if (
        origBlock.type === TYPE.plural &&
        transBlock.type === TYPE.plural &&
        origBlock.offset !== transBlock.offset
      ) {
        errors.push(
          `Plural offset mismatch for {${varName}}: expected ${origBlock.offset}, got ${transBlock.offset}`,
        );
      }

      // "other" is required by the ICU spec for both plural and select
      if (!transBlock.options['other']) {
        errors.push(
          `Missing required "other" case in ICU block for {${varName}}`,
        );
      }

      // Exact-value cases (=0, =1, etc.) must be preserved
      for (const key of Object.keys(origBlock.options)) {
        if (key.startsWith('=') && !transBlock.options[key]) {
          errors.push(
            `Missing exact-value case "${key}" in ICU block for {${varName}}`,
          );
        }
      }
    }
  }

  /**
   * Collect all argument/variable names from an AST, recursing into
   * plural/select options and tag children.
   */
  private collectArgNames(elements: MessageFormatElement[]): Set<string> {
    const names = new Set<string>();

    for (const el of elements) {
      switch (el.type) {
        case TYPE.argument:
        case TYPE.number:
        case TYPE.date:
        case TYPE.time:
          names.add(el.value);
          break;

        case TYPE.plural:
        case TYPE.select:
          names.add(el.value);
          for (const option of Object.values<PluralOrSelectOption>(
            el.options,
          )) {
            for (const name of this.collectArgNames(option.value)) {
              names.add(name);
            }
          }
          break;

        case TYPE.tag:
          for (const name of this.collectArgNames(el.children)) {
            names.add(name);
          }
          break;
      }
    }

    return names;
  }

  /**
   * Collect all ICU blocks (plural/select elements) keyed by variable name,
   * recursing into nested options and tag children.
   */
  private collectIcuBlocks(
    elements: MessageFormatElement[],
  ): Map<string, IcuBlock> {
    const blocks = new Map<string, IcuBlock>();

    for (const el of elements) {
      if (el.type === TYPE.plural || el.type === TYPE.select) {
        blocks.set(el.value, el as IcuBlock);
        // Recurse into case branches for nested ICU blocks
        for (const option of Object.values<PluralOrSelectOption>(el.options)) {
          for (const [key, block] of this.collectIcuBlocks(option.value)) {
            blocks.set(key, block);
          }
        }
      } else if (el.type === TYPE.tag) {
        for (const [key, block] of this.collectIcuBlocks(el.children)) {
          blocks.set(key, block);
        }
      }
    }

    return blocks;
  }
}
