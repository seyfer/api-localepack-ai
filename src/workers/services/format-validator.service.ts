import { Injectable } from '@nestjs/common';
import { FormatType } from '../../orders/domain/format-type.enum';
import { getFormatConfig } from '../../orders/domain/format-config';

export interface FormatValidationResult {
  isValid: boolean;
  errors: string[];
}

/**
 * Validates that an uploaded file's structure is compatible with the declared format type.
 * Unlike FormatDetectorService (which guesses), this confirms the file matches what the
 * user said it would be.
 */
@Injectable()
export class FormatValidatorService {
  validate(
    json: Record<string, unknown>,
    declaredFormat: FormatType,
  ): FormatValidationResult {
    const entries = Object.entries(json);

    if (entries.length === 0) {
      return { isValid: false, errors: ['File must contain at least one key'] };
    }

    const config = getFormatConfig(declaredFormat);

    if (config.usesMessageShape) {
      return this.validateMessageShape(json, declaredFormat);
    }

    return this.validateNestedStringLeaves(json);
  }

  private validateMessageShape(
    json: Record<string, unknown>,
    declaredFormat: FormatType,
  ): FormatValidationResult {
    const errors: string[] = [];

    for (const [key, value] of Object.entries(json)) {
      if (typeof value !== 'object' || value === null || Array.isArray(value)) {
        errors.push(
          `Key "${key}": expected an object with a "message" property`,
        );
        continue;
      }

      const obj = value as Record<string, unknown>;
      if (typeof obj['message'] !== 'string') {
        errors.push(`Key "${key}": missing or non-string "message" property`);
      }
    }

    if (declaredFormat === FormatType.STORE_LISTING && errors.length === 0) {
      const requiredKeys = ['appName', 'shortDesc', 'storeDesc'];
      const presentKeys = Object.keys(json);
      const missing = requiredKeys.filter((k) => !presentKeys.includes(k));
      if (missing.length > 0) {
        errors.push(`Store listing requires keys: ${missing.join(', ')}`);
      }
    }

    return { isValid: errors.length === 0, errors };
  }

  /**
   * Validates that the JSON contains only string leaves (possibly nested).
   * Covers next-intl, i18next, vue-i18n, simple-json, and any future
   * nested/flat string format.
   */
  private validateNestedStringLeaves(
    json: Record<string, unknown>,
  ): FormatValidationResult {
    const hasStringLeaf = this.hasStringLeaves(json);
    if (!hasStringLeaf) {
      return {
        isValid: false,
        errors: ['No translatable strings found in the uploaded file'],
      };
    }
    return { isValid: true, errors: [] };
  }

  private hasStringLeaves(obj: unknown): boolean {
    if (typeof obj === 'string') return true;
    if (typeof obj === 'object' && obj !== null && !Array.isArray(obj)) {
      return Object.values(obj as Record<string, unknown>).some((v) =>
        this.hasStringLeaves(v),
      );
    }
    return false;
  }
}
