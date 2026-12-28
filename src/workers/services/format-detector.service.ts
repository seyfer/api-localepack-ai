import { Injectable } from '@nestjs/common';
import { FormatType } from '../../orders/domain/format-type.enum';

export interface FormatDetectionResult {
  formatType: FormatType;
  hasICU: boolean;
  nestingDepth: number;
  hasPluralisation: boolean;
}

/**
 * Detects the i18n format of an uploaded JSON file.
 *
 * Detection rules (applied in order):
 * 1. chrome     — all top-level values are objects with a `message` string field
 * 2. i18next    — {{doubleBrace}} variable syntax OR keys ending in plural suffixes
 * 3. next-intl  — nested objects and/or {singleBrace} variable syntax (no `message` wrapper)
 * 4. simple-json — flat string values, no nesting, no known variable syntax
 */
@Injectable()
export class FormatDetectorService {
  private static readonly ICU_PATTERN = /\{[a-zA-Z_]\w*,\s*(plural|select)/;
  private static readonly SINGLE_BRACE_PATTERN = /\{[a-zA-Z_]\w*\}/;
  private static readonly DOUBLE_BRACE_PATTERN = /\{\{[a-zA-Z_]\w*\}\}/;
  private static readonly I18NEXT_PLURAL_SUFFIXES =
    /_(zero|one|two|few|many|other|plural)$/;

  detect(json: Record<string, unknown>): FormatDetectionResult {
    const formatType = this.detectFormat(json);
    const hasICU = this.detectICU(json);
    const nestingDepth = this.getDepth(json);
    const hasPluralisation = this.detectPluralisation(json);

    return { formatType, hasICU, nestingDepth, hasPluralisation };
  }

  private detectFormat(json: Record<string, unknown>): FormatType {
    const entries = Object.entries(json);
    if (entries.length === 0) return FormatType.SIMPLE_JSON;

    // 1. Chrome: all top-level values are objects with a `message` string field
    const isChrome = entries.every(([, value]) => {
      if (typeof value !== 'object' || value === null || Array.isArray(value)) {
        return false;
      }
      const obj = value as Record<string, unknown>;
      return typeof obj['message'] === 'string';
    });

    if (isChrome) return FormatType.CHROME;

    // Collect all leaf string values for further analysis
    const allLeafStrings = this.collectLeafStrings(json);
    const allKeys = this.collectAllKeys(json);

    // 2. i18next: {{doubleBrace}} or plural-suffix keys (_one, _other, _zero, etc.)
    const hasDoubleBrace = allLeafStrings.some((s) =>
      FormatDetectorService.DOUBLE_BRACE_PATTERN.test(s),
    );
    const hasPluralKey = allKeys.some((k) =>
      FormatDetectorService.I18NEXT_PLURAL_SUFFIXES.test(k),
    );

    if (hasDoubleBrace || hasPluralKey) return FormatType.I18NEXT;

    // 3. next-intl: nested objects and/or {singleBrace} variables
    const hasNesting = entries.some(([, value]) => {
      return (
        typeof value === 'object' && value !== null && !Array.isArray(value)
      );
    });
    const hasSingleBrace = allLeafStrings.some((s) =>
      FormatDetectorService.SINGLE_BRACE_PATTERN.test(s),
    );

    if (hasNesting || hasSingleBrace) return FormatType.NEXT_INTL;

    // 4. simple-json: flat string values with no known variable syntax
    return FormatType.SIMPLE_JSON;
  }

  private detectICU(json: Record<string, unknown>): boolean {
    const leaves = this.collectLeafStrings(json);
    return leaves.some((s) => FormatDetectorService.ICU_PATTERN.test(s));
  }

  private detectPluralisation(json: Record<string, unknown>): boolean {
    const keys = this.collectAllKeys(json);
    const hasPluralKeys = keys.some((k) =>
      FormatDetectorService.I18NEXT_PLURAL_SUFFIXES.test(k),
    );
    if (hasPluralKeys) return true;

    const leaves = this.collectLeafStrings(json);
    return leaves.some((s) => FormatDetectorService.ICU_PATTERN.test(s));
  }

  getDepth(obj: unknown, current = 0): number {
    if (typeof obj !== 'object' || obj === null || Array.isArray(obj)) {
      return current;
    }
    const children = Object.values(obj as Record<string, unknown>);
    if (children.length === 0) return current;
    return Math.max(
      ...children.map((child) => this.getDepth(child, current + 1)),
    );
  }

  private collectLeafStrings(obj: unknown): string[] {
    const result: string[] = [];
    this.walkLeaves(obj, result);
    return result;
  }

  private walkLeaves(obj: unknown, result: string[]): void {
    if (typeof obj === 'string') {
      result.push(obj);
    } else if (typeof obj === 'object' && obj !== null && !Array.isArray(obj)) {
      for (const value of Object.values(obj as Record<string, unknown>)) {
        this.walkLeaves(value, result);
      }
    }
  }

  private collectAllKeys(obj: unknown, prefix = ''): string[] {
    const result: string[] = [];
    if (typeof obj === 'object' && obj !== null && !Array.isArray(obj)) {
      for (const [key, value] of Object.entries(
        obj as Record<string, unknown>,
      )) {
        const fullKey = prefix ? `${prefix}.${key}` : key;
        result.push(fullKey);
        result.push(...this.collectAllKeys(value, fullKey));
      }
    }
    return result;
  }
}
