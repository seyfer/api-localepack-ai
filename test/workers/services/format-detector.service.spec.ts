import { beforeEach, describe, it, expect } from 'vitest';
import { Test, TestingModule } from '@nestjs/testing';
import { FormatDetectorService } from '../../../src/workers/services/format-detector.service';
import { FormatType } from '../../../src/orders/domain/format-type.enum';

// ── Fixtures ──────────────────────────────────────────────────────────────────

const CHROME_FIXTURE = {
  appName: { message: 'LocalePack', description: 'App name' },
  signIn: { message: 'Sign in', description: 'Sign in button' },
};

const CHROME_WITH_PLACEHOLDERS_FIXTURE = {
  greeting: {
    message: 'Hello, $NAME$',
    description: 'Greeting',
    placeholders: { NAME: { content: '$1' } },
  },
};

const I18NEXT_DOUBLE_BRACE_FIXTURE = {
  greeting: 'Hello {{name}}',
  save: 'Save changes',
};

const I18NEXT_PLURAL_KEY_FIXTURE = {
  item: 'Item',
  item_plural: 'Items',
  loaded: 'Loaded',
};

const NEXT_INTL_NESTED_FIXTURE = {
  HomePage: {
    title: 'Welcome',
    cta: 'Get Started',
  },
  Common: {
    save: 'Save',
  },
};

const NEXT_INTL_SINGLE_BRACE_FLAT_FIXTURE = {
  greeting: 'Hello {name}',
  farewell: 'Goodbye {name}',
};

const NEXT_INTL_ICU_FIXTURE = {
  HomePage: {
    title: 'Welcome',
    items: '{count, plural, one {# item} other {# items}}',
  },
};

const SIMPLE_JSON_FIXTURE = {
  title: 'Welcome',
  description: 'A great app',
  submit: 'Submit',
};

// ─────────────────────────────────────────────────────────────────────────────

describe('FormatDetectorService', () => {
  let service: FormatDetectorService;

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [FormatDetectorService],
    }).compile();

    module.useLogger(false);
    service = module.get<FormatDetectorService>(FormatDetectorService);
  });

  it('should be defined', () => {
    expect(service).toBeDefined();
  });

  // ── Format detection ───────────────────────────────────────────────────────

  describe('detect() — format type', () => {
    it('should detect Chrome extension format', () => {
      const result = service.detect(CHROME_FIXTURE);
      expect(result.formatType).toBe(FormatType.CHROME);
    });

    it('should detect Chrome format when placeholders are present', () => {
      const result = service.detect(CHROME_WITH_PLACEHOLDERS_FIXTURE);
      expect(result.formatType).toBe(FormatType.CHROME);
    });

    it('should detect i18next from {{doubleBrace}} variable syntax', () => {
      const result = service.detect(I18NEXT_DOUBLE_BRACE_FIXTURE);
      expect(result.formatType).toBe(FormatType.I18NEXT);
    });

    it('should detect i18next from _plural key suffix', () => {
      const result = service.detect(I18NEXT_PLURAL_KEY_FIXTURE);
      expect(result.formatType).toBe(FormatType.I18NEXT);
    });

    it('should detect i18next from _one plural suffix', () => {
      const result = service.detect({
        item_one: 'Item',
        item_other: 'Items',
      });
      expect(result.formatType).toBe(FormatType.I18NEXT);
    });

    it('should detect i18next from _zero plural suffix', () => {
      const result = service.detect({
        item_zero: 'No items',
        item_other: 'Items',
      });
      expect(result.formatType).toBe(FormatType.I18NEXT);
    });

    it('should detect i18next from _few plural suffix', () => {
      const result = service.detect({
        item_few: 'A few items',
        item_other: 'Items',
      });
      expect(result.formatType).toBe(FormatType.I18NEXT);
    });

    it('should detect i18next from _many plural suffix', () => {
      const result = service.detect({
        item_many: 'Many items',
        item_other: 'Items',
      });
      expect(result.formatType).toBe(FormatType.I18NEXT);
    });

    it('should detect next-intl from nested object structure', () => {
      const result = service.detect(NEXT_INTL_NESTED_FIXTURE);
      expect(result.formatType).toBe(FormatType.NEXT_INTL);
    });

    it('should detect next-intl from flat {singleBrace} variable syntax', () => {
      const result = service.detect(NEXT_INTL_SINGLE_BRACE_FLAT_FIXTURE);
      expect(result.formatType).toBe(FormatType.NEXT_INTL);
    });

    it('should detect simple-json from flat string values with no known variable syntax', () => {
      const result = service.detect(SIMPLE_JSON_FIXTURE);
      expect(result.formatType).toBe(FormatType.SIMPLE_JSON);
    });

    it('should return SIMPLE_JSON for an empty object', () => {
      const result = service.detect({});
      expect(result.formatType).toBe(FormatType.SIMPLE_JSON);
    });

    it('should not detect i18next for next-intl {singleBrace} variables', () => {
      const result = service.detect(NEXT_INTL_SINGLE_BRACE_FLAT_FIXTURE);
      expect(result.formatType).not.toBe(FormatType.I18NEXT);
    });

    it('should prefer i18next over next-intl when both {{}} and nesting present', () => {
      const mixed = {
        HomePage: { title: 'Hello {{name}}' },
      };
      const result = service.detect(mixed);
      expect(result.formatType).toBe(FormatType.I18NEXT);
    });

    it('should not be confused by nested ICU braces in next-intl format', () => {
      const result = service.detect(NEXT_INTL_ICU_FIXTURE);
      expect(result.formatType).toBe(FormatType.NEXT_INTL);
    });
  });

  // ── ICU detection ──────────────────────────────────────────────────────────

  describe('detect() — hasICU', () => {
    it('should return hasICU=true when a plural ICU message is present', () => {
      const result = service.detect(NEXT_INTL_ICU_FIXTURE);
      expect(result.hasICU).toBe(true);
    });

    it('should return hasICU=true when a select ICU message is present', () => {
      const json = {
        msg: '{gender, select, male {He} female {She} other {They}}',
      };
      const result = service.detect(json);
      expect(result.hasICU).toBe(true);
    });

    it('should return hasICU=false for simple {variable} strings (not ICU)', () => {
      const result = service.detect(NEXT_INTL_SINGLE_BRACE_FLAT_FIXTURE);
      expect(result.hasICU).toBe(false);
    });

    it('should return hasICU=false for plain text strings', () => {
      const result = service.detect(SIMPLE_JSON_FIXTURE);
      expect(result.hasICU).toBe(false);
    });

    it('should return hasICU=false for Chrome format without ICU', () => {
      const result = service.detect(CHROME_FIXTURE);
      expect(result.hasICU).toBe(false);
    });

    it('should return hasICU=true for deeply nested ICU values', () => {
      const json = {
        a: { b: { c: '{n, plural, one {# thing} other {# things}}' } },
      };
      const result = service.detect(json);
      expect(result.hasICU).toBe(true);
    });
  });

  // ── Nesting depth ──────────────────────────────────────────────────────────

  describe('detect() — nestingDepth', () => {
    it('should return depth 1 for flat string values', () => {
      const result = service.detect(SIMPLE_JSON_FIXTURE);
      expect(result.nestingDepth).toBe(1);
    });

    it('should return depth 2 for one level of nesting', () => {
      const result = service.detect(NEXT_INTL_NESTED_FIXTURE);
      expect(result.nestingDepth).toBe(2);
    });

    it('should return depth 3 for two levels of nesting', () => {
      const json = { a: { b: { c: 'value' } } };
      const result = service.detect(json);
      expect(result.nestingDepth).toBe(3);
    });

    it('should return depth 0 for an empty object', () => {
      const result = service.detect({});
      expect(result.nestingDepth).toBe(0);
    });

    it('should return the maximum depth across all branches', () => {
      const json = {
        shallow: 'text',
        deep: { deeper: { deepest: 'value' } },
        mid: { child: 'text' },
      };
      const result = service.detect(json);
      expect(result.nestingDepth).toBe(3);
    });
  });

  // ── Pluralisation detection ────────────────────────────────────────────────

  describe('detect() — hasPluralisation', () => {
    it('should return hasPluralisation=true when _plural key is present', () => {
      const result = service.detect(I18NEXT_PLURAL_KEY_FIXTURE);
      expect(result.hasPluralisation).toBe(true);
    });

    it('should return hasPluralisation=true when ICU plural is present', () => {
      const result = service.detect(NEXT_INTL_ICU_FIXTURE);
      expect(result.hasPluralisation).toBe(true);
    });

    it('should return hasPluralisation=false for simple strings', () => {
      const result = service.detect(SIMPLE_JSON_FIXTURE);
      expect(result.hasPluralisation).toBe(false);
    });
  });

  // ── getDepth standalone ────────────────────────────────────────────────────

  describe('getDepth()', () => {
    it('should return 0 for a primitive value', () => {
      expect(service.getDepth('string')).toBe(0);
      expect(service.getDepth(42)).toBe(0);
      expect(service.getDepth(null)).toBe(0);
    });

    it('should return 1 for a flat object', () => {
      expect(service.getDepth({ a: 'x', b: 'y' })).toBe(1);
    });

    it('should return the correct depth for nested objects', () => {
      expect(service.getDepth({ a: { b: { c: 'x' } } })).toBe(3);
    });

    it('should ignore array values (treats them as primitives)', () => {
      expect(service.getDepth({ a: [1, 2, 3] })).toBe(1);
    });
  });
});
