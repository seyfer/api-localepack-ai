import { beforeEach, describe, it, expect } from 'vitest';
import { Test, TestingModule } from '@nestjs/testing';
import { FormatValidatorService } from '../../../src/workers/services/format-validator.service';
import { FormatType } from '../../../src/orders/domain/format-type.enum';

// ── Fixtures ──────────────────────────────────────────────────────────────────

const VALID_CHROME_FIXTURE = {
  appName: { message: 'LocalePack', description: 'App name' },
  signIn: { message: 'Sign in', description: 'Sign in button' },
};

const CHROME_NON_OBJECT_VALUES = {
  appName: 'LocalePack',
  signIn: 42,
};

const CHROME_MISSING_MESSAGE = {
  appName: { description: 'App name' },
  signIn: { message: 'Sign in' },
};

const CHROME_NULL_VALUE = {
  appName: null,
  signIn: { message: 'Sign in' },
};

const CHROME_ARRAY_VALUE = {
  appName: ['LocalePack'],
  signIn: { message: 'Sign in' },
};

const CHROME_NON_STRING_MESSAGE = {
  appName: { message: 123 },
  signIn: { message: 'Sign in' },
};

const VALID_STORE_LISTING_FIXTURE = {
  appName: { message: 'LocalePack' },
  shortDesc: { message: 'Translate your Chrome extension' },
  storeDesc: { message: 'A great tool for developers.' },
};

const STORE_LISTING_MISSING_KEYS = {
  appName: { message: 'LocalePack' },
};

const SIMPLE_JSON_FIXTURE = {
  title: 'Welcome',
  description: 'A great app',
};

const NESTED_JSON_FIXTURE = {
  HomePage: {
    title: 'Welcome',
    cta: 'Get Started',
  },
  Common: {
    save: 'Save',
  },
};

const DEEPLY_NESTED_FIXTURE = {
  level1: {
    level2: {
      level3: {
        level4: 'deep value',
      },
    },
  },
};

const NO_STRING_LEAVES_FIXTURE = {
  count: 42,
  active: true,
  tags: [1, 2, 3],
};

const MIXED_NO_STRING_LEAVES = {
  settings: {
    count: 100,
    enabled: true,
  },
  data: [1, 2],
};

// ─────────────────────────────────────────────────────────────────────────────

describe('FormatValidatorService', () => {
  let service: FormatValidatorService;

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [FormatValidatorService],
    }).compile();

    module.useLogger(false);
    service = module.get<FormatValidatorService>(FormatValidatorService);
  });

  it('should be defined', () => {
    expect(service).toBeDefined();
  });

  // ── Empty object ────────────────────────────────────────────────────────────

  describe('validate() — empty input', () => {
    it('should return invalid for an empty object', () => {
      const result = service.validate({}, FormatType.CHROME);
      expect(result.isValid).toBe(false);
      expect(result.errors).toHaveLength(1);
      expect(result.errors[0]).toBe('File must contain at least one key');
    });

    it('should return invalid for an empty object regardless of format', () => {
      const result = service.validate({}, FormatType.NEXT_INTL);
      expect(result.isValid).toBe(false);
      expect(result.errors[0]).toBe('File must contain at least one key');
    });
  });

  // ── Chrome format (message shape) ─────────────────────────────────────────

  describe('validate() — Chrome format', () => {
    it('should return valid for correct Chrome message objects', () => {
      const result = service.validate(VALID_CHROME_FIXTURE, FormatType.CHROME);
      expect(result.isValid).toBe(true);
      expect(result.errors).toHaveLength(0);
    });

    it('should return errors for non-object values', () => {
      const result = service.validate(
        CHROME_NON_OBJECT_VALUES,
        FormatType.CHROME,
      );
      expect(result.isValid).toBe(false);
      expect(result.errors).toHaveLength(2);
      expect(result.errors[0]).toContain('appName');
      expect(result.errors[0]).toContain('expected an object');
      expect(result.errors[1]).toContain('signIn');
    });

    it('should return an error for null values', () => {
      const result = service.validate(CHROME_NULL_VALUE, FormatType.CHROME);
      expect(result.isValid).toBe(false);
      expect(result.errors).toHaveLength(1);
      expect(result.errors[0]).toContain('appName');
      expect(result.errors[0]).toContain('expected an object');
    });

    it('should return an error for array values', () => {
      const result = service.validate(CHROME_ARRAY_VALUE, FormatType.CHROME);
      expect(result.isValid).toBe(false);
      expect(result.errors).toHaveLength(1);
      expect(result.errors[0]).toContain('appName');
      expect(result.errors[0]).toContain('expected an object');
    });

    it('should return an error for missing message property', () => {
      const result = service.validate(
        CHROME_MISSING_MESSAGE,
        FormatType.CHROME,
      );
      expect(result.isValid).toBe(false);
      expect(result.errors).toHaveLength(1);
      expect(result.errors[0]).toContain('appName');
      expect(result.errors[0]).toContain('missing or non-string "message"');
    });

    it('should return an error for non-string message property', () => {
      const result = service.validate(
        CHROME_NON_STRING_MESSAGE,
        FormatType.CHROME,
      );
      expect(result.isValid).toBe(false);
      expect(result.errors).toHaveLength(1);
      expect(result.errors[0]).toContain('appName');
      expect(result.errors[0]).toContain('missing or non-string "message"');
    });

    it('should accumulate multiple errors across keys', () => {
      const json = {
        a: 'string',
        b: null,
        c: { description: 'no message' },
        d: { message: 'valid' },
      };
      const result = service.validate(json, FormatType.CHROME);
      expect(result.isValid).toBe(false);
      expect(result.errors).toHaveLength(3);
    });
  });

  // ── Store listing format ──────────────────────────────────────────────────

  describe('validate() — Store listing format', () => {
    it('should return valid when all required keys are present', () => {
      const result = service.validate(
        VALID_STORE_LISTING_FIXTURE,
        FormatType.STORE_LISTING,
      );
      expect(result.isValid).toBe(true);
      expect(result.errors).toHaveLength(0);
    });

    it('should return valid with extra keys beyond the required ones', () => {
      const json = {
        ...VALID_STORE_LISTING_FIXTURE,
        extraKey: { message: 'Extra value' },
      };
      const result = service.validate(json, FormatType.STORE_LISTING);
      expect(result.isValid).toBe(true);
      expect(result.errors).toHaveLength(0);
    });

    it('should report missing required keys', () => {
      const result = service.validate(
        STORE_LISTING_MISSING_KEYS,
        FormatType.STORE_LISTING,
      );
      expect(result.isValid).toBe(false);
      expect(result.errors).toHaveLength(1);
      expect(result.errors[0]).toContain('Store listing requires keys');
      expect(result.errors[0]).toContain('shortDesc');
      expect(result.errors[0]).toContain('storeDesc');
    });

    it('should not check required keys if message shape errors exist', () => {
      // When message shape validation fails, the required-keys check is skipped
      const json = {
        appName: 'not an object',
      };
      const result = service.validate(json, FormatType.STORE_LISTING);
      expect(result.isValid).toBe(false);
      // Only the message shape error should be reported, not the missing keys
      expect(result.errors).toHaveLength(1);
      expect(result.errors[0]).toContain('expected an object');
    });
  });

  // ── Nested string leaves (next-intl, i18next, simple-json, vue-i18n) ──────

  describe('validate() — nested string leaves formats', () => {
    it('should return valid for flat string values (SIMPLE_JSON)', () => {
      const result = service.validate(
        SIMPLE_JSON_FIXTURE,
        FormatType.SIMPLE_JSON,
      );
      expect(result.isValid).toBe(true);
      expect(result.errors).toHaveLength(0);
    });

    it('should return valid for nested string values (NEXT_INTL)', () => {
      const result = service.validate(
        NESTED_JSON_FIXTURE,
        FormatType.NEXT_INTL,
      );
      expect(result.isValid).toBe(true);
      expect(result.errors).toHaveLength(0);
    });

    it('should return valid for deeply nested objects with string leaves', () => {
      const result = service.validate(
        DEEPLY_NESTED_FIXTURE,
        FormatType.NEXT_INTL,
      );
      expect(result.isValid).toBe(true);
      expect(result.errors).toHaveLength(0);
    });

    it('should return invalid when no string leaves exist (only numbers/booleans)', () => {
      const result = service.validate(
        NO_STRING_LEAVES_FIXTURE,
        FormatType.SIMPLE_JSON,
      );
      expect(result.isValid).toBe(false);
      expect(result.errors).toHaveLength(1);
      expect(result.errors[0]).toBe(
        'No translatable strings found in the uploaded file',
      );
    });

    it('should return invalid for nested objects with no string leaves', () => {
      const result = service.validate(
        MIXED_NO_STRING_LEAVES,
        FormatType.I18NEXT,
      );
      expect(result.isValid).toBe(false);
      expect(result.errors[0]).toBe(
        'No translatable strings found in the uploaded file',
      );
    });

    it('should return valid if at least one string leaf exists among non-strings', () => {
      const json = {
        count: 42,
        nested: {
          label: 'Hello',
        },
      };
      const result = service.validate(json, FormatType.VUE_I18N);
      expect(result.isValid).toBe(true);
      expect(result.errors).toHaveLength(0);
    });

    it('should work for all non-message-shape format types', () => {
      const formats = [
        FormatType.NEXT_INTL,
        FormatType.I18NEXT,
        FormatType.REACT_I18NEXT,
        FormatType.SIMPLE_JSON,
        FormatType.VUE_I18N,
      ];

      for (const format of formats) {
        const result = service.validate(SIMPLE_JSON_FIXTURE, format);
        expect(result.isValid).toBe(true);
        expect(result.errors).toHaveLength(0);
      }
    });
  });

  // ── Format routing ────────────────────────────────────────────────────────

  describe('validate() — format routing', () => {
    it('should route CHROME to message shape validation', () => {
      // A valid nested-leaves input should fail Chrome validation
      const result = service.validate(SIMPLE_JSON_FIXTURE, FormatType.CHROME);
      expect(result.isValid).toBe(false);
      expect(result.errors[0]).toContain('expected an object');
    });

    it('should route STORE_LISTING to message shape validation', () => {
      const result = service.validate(
        SIMPLE_JSON_FIXTURE,
        FormatType.STORE_LISTING,
      );
      expect(result.isValid).toBe(false);
      expect(result.errors[0]).toContain('expected an object');
    });

    it('should route NEXT_INTL to nested string leaves validation', () => {
      // A valid Chrome input should pass nested leaves (objects have string leaves in message)
      const result = service.validate(
        NO_STRING_LEAVES_FIXTURE,
        FormatType.NEXT_INTL,
      );
      expect(result.isValid).toBe(false);
      expect(result.errors[0]).toContain('No translatable strings');
    });
  });
});
