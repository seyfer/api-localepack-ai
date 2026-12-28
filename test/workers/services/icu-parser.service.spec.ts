import { beforeEach, describe, it, expect } from 'vitest';
import { Test, TestingModule } from '@nestjs/testing';
import { IcuParserService } from '../../../src/workers/services/icu-parser.service';

// ── ICU fixtures ───────────────────────────────────────────────────────────

const PLURAL_EN = '{count, plural, one {# item} other {# items}}';
const PLURAL_EN_TRANSLATED_DE =
  '{count, plural, one {# Artikel} other {# Artikel}}';

const SELECT_GENDER =
  '{gender, select, male {He said} female {She said} other {They said}}';
const SELECT_GENDER_DE =
  '{gender, select, male {Er sagte} female {Sie sagte} other {Sie sagten}}';

// Arabic has 6 plural forms: zero, one, two, few, many, other
const PLURAL_ARABIC =
  '{count, plural, zero {لا عناصر} one {عنصر واحد} two {عنصران} few {# عناصر} many {# عنصرًا} other {# عنصر}}';

const PLURAL_WITH_OFFSET =
  '{count, plural, offset:1 one {# friend} other {# friends}}';
const PLURAL_WITH_OFFSET_WRONG_OFFSET =
  '{count, plural, offset:2 one {# friend} other {# friends}}';

const PLURAL_WITH_EXACT_CASES =
  '{count, plural, =0 {No items} =1 {One item} other {# items}}';

const NESTED_ICU =
  '{gender, select, male {{count, plural, one {He has # item} other {He has # items}}} other {{count, plural, one {They have # item} other {They have # items}}}}';

const PLAIN_TEXT = 'Hello, welcome to our platform!';
const SIMPLE_VARIABLE = 'Hello {name}, you have messages.';
const REACT_VARIABLE = 'Hello {{name}}';
const INVALID_ICU = '{count, plural, one {missing closing brace other {items}}';

// ── ICU quoting fixtures ─────────────────────────────────────────────────────

const QUOTED_NAME_EN = `Pipe plurals and '{name}' placeholders came back intact.`;
const QUOTED_NAME_DE_BROKEN = `Pipe-Plurale und \u201E{name}\u201C-Platzhalter blieben dabei intakt.`;
const QUOTED_NAME_DE_FIXED = `Pipe-Plurale und \u201E'{name}'\u201C-Platzhalter blieben dabei intakt.`;

const QUOTED_PLACEHOLDER_EN = `Are '{placeholder}' tokens preserved?`;
const QUOTED_PLACEHOLDER_DE_BROKEN = `Werden \u201E{placeholder}\u201C-Tokens beibehalten?`;
const QUOTED_PLACEHOLDER_DE_FIXED = `Werden \u201E'{placeholder}'\u201C-Tokens beibehalten?`;

const QUOTED_MULTI_EN = `Tokens like '{name}', '{count}', and linked locale messages are kept.`;
const QUOTED_MULTI_DE_BROKEN = `Tokens wie \u201E{name}\u201C, \u201E{count}\u201C und verknüpfte Locale-Messages bleiben erhalten.`;

const REAL_VARIABLE_EN = 'Hello {name}, you have {count} items.';
const REAL_VARIABLE_DE = 'Hallo {name}, Sie haben {count} Artikel.';

// ─────────────────────────────────────────────────────────────────────────────

describe('IcuParserService', () => {
  let service: IcuParserService;

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [IcuParserService],
    }).compile();

    module.useLogger(false);
    service = module.get<IcuParserService>(IcuParserService);
  });

  it('should be defined', () => {
    expect(service).toBeDefined();
  });

  // ── hasICU ─────────────────────────────────────────────────────────────────

  describe('hasICU()', () => {
    it('should return true for a standard English plural message', () => {
      expect(service.hasICU(PLURAL_EN)).toBe(true);
    });

    it('should return true for a select message', () => {
      expect(service.hasICU(SELECT_GENDER)).toBe(true);
    });

    it('should return true for Arabic 6-form plural', () => {
      expect(service.hasICU(PLURAL_ARABIC)).toBe(true);
    });

    it('should return true for nested ICU (select containing plural)', () => {
      expect(service.hasICU(NESTED_ICU)).toBe(true);
    });

    it('should return true for plural with offset', () => {
      expect(service.hasICU(PLURAL_WITH_OFFSET)).toBe(true);
    });

    it('should return false for plain text', () => {
      expect(service.hasICU(PLAIN_TEXT)).toBe(false);
    });

    it('should return false for a simple next-intl variable {name}', () => {
      expect(service.hasICU(SIMPLE_VARIABLE)).toBe(false);
    });

    it('should return false for a react-i18next variable {{name}}', () => {
      expect(service.hasICU(REACT_VARIABLE)).toBe(false);
    });

    it('should return false for an invalid/malformed ICU string (parse error)', () => {
      expect(service.hasICU(INVALID_ICU)).toBe(false);
    });

    it('should return false for an empty string', () => {
      expect(service.hasICU('')).toBe(false);
    });
  });

  // ── extractTextSegments ────────────────────────────────────────────────────

  describe('extractTextSegments()', () => {
    it('should extract case texts from a simple plural', () => {
      const segments = service.extractTextSegments(PLURAL_EN);
      // Literal text inside cases: ' item' and ' items' (# is a PoundElement, not literal)
      expect(segments).toContain(' item');
      expect(segments).toContain(' items');
    });

    it('should extract case texts from a select message', () => {
      const segments = service.extractTextSegments(SELECT_GENDER);
      expect(segments.some((s) => s.includes('He said'))).toBe(true);
      expect(segments.some((s) => s.includes('She said'))).toBe(true);
      expect(segments.some((s) => s.includes('They said'))).toBe(true);
    });

    it('should extract plain literal text mixed with ICU blocks', () => {
      const msg =
        'You have {count, plural, one {# message} other {# messages}}.';
      const segments = service.extractTextSegments(msg);
      expect(segments.some((s) => s.includes('You have'))).toBe(true);
    });

    it('should return an empty array for plain text (no literals stripped)', () => {
      // Plain text IS a LiteralElement — it gets returned
      const segments = service.extractTextSegments(PLAIN_TEXT);
      expect(segments).toContain(PLAIN_TEXT);
    });

    it('should return an empty array for invalid ICU (parse error)', () => {
      expect(service.extractTextSegments(INVALID_ICU)).toEqual([]);
    });

    it('should return an empty array for empty string', () => {
      expect(service.extractTextSegments('')).toEqual([]);
    });
  });

  // ── reconstruct ────────────────────────────────────────────────────────────

  describe('reconstruct()', () => {
    it('should replace a segment in the original string', () => {
      const segments = new Map([['item', 'Artikel']]);
      const result = service.reconstruct(' item', segments);
      expect(result).toBe(' Artikel');
    });

    it('should replace multiple segments', () => {
      const original = 'Hello world';
      const segments = new Map([
        ['Hello', 'Hallo'],
        ['world', 'Welt'],
      ]);
      const result = service.reconstruct(original, segments);
      expect(result).toBe('Hallo Welt');
    });

    it('should return the original string when the map is empty', () => {
      expect(service.reconstruct(PLURAL_EN, new Map())).toBe(PLURAL_EN);
    });
  });

  // ── validate ───────────────────────────────────────────────────────────────

  describe('validate()', () => {
    it('should return valid=true when structures are identical', () => {
      const result = service.validate(PLURAL_EN, PLURAL_EN);
      expect(result.valid).toBe(true);
      expect(result.errors).toHaveLength(0);
    });

    it('should return valid=true for correctly translated German plural', () => {
      const result = service.validate(PLURAL_EN, PLURAL_EN_TRANSLATED_DE);
      expect(result.valid).toBe(true);
    });

    it('should return valid=true for correctly translated gender select', () => {
      const result = service.validate(SELECT_GENDER, SELECT_GENDER_DE);
      expect(result.valid).toBe(true);
    });

    it('should return valid=true for Arabic 6-form plural (parser handles all forms)', () => {
      const result = service.validate(PLURAL_ARABIC, PLURAL_ARABIC);
      expect(result.valid).toBe(true);
    });

    it('should return valid=true for nested ICU (select containing plural)', () => {
      const result = service.validate(NESTED_ICU, NESTED_ICU);
      expect(result.valid).toBe(true);
    });

    it('should return valid=false when a variable is missing from translation', () => {
      const translated = '{total, plural, one {# item} other {# items}}'; // 'count' → 'total'
      const result = service.validate(PLURAL_EN, translated);
      expect(result.valid).toBe(false);
      expect(result.errors.some((e) => e.includes('count'))).toBe(true);
    });

    it('should return valid=false when the ICU block is missing entirely', () => {
      const result = service.validate(PLURAL_EN, 'items'); // no plural block at all
      expect(result.valid).toBe(false);
      expect(result.errors.some((e) => e.includes('count'))).toBe(true);
    });

    it('should return valid=false when block type changes (plural → select)', () => {
      const wrongType = '{count, select, one {item} other {items}}';
      const result = service.validate(PLURAL_EN, wrongType);
      expect(result.valid).toBe(false);
      expect(result.errors.some((e) => e.includes('plural'))).toBe(true);
    });

    it('should return valid=false when "other" case is missing in translation', () => {
      const missingOther = '{count, plural, one {# Artikel}}';
      const result = service.validate(PLURAL_EN, missingOther);
      expect(result.valid).toBe(false);
      // The @formatjs parser enforces "other" at parse time (ICU spec requirement),
      // so it throws a SyntaxError rather than reaching structural validation.
      // Either way, at least one error must be reported.
      expect(result.errors.length).toBeGreaterThan(0);
    });

    it('should return valid=false when an exact-value case (=0) is missing in translation', () => {
      const translated = '{count, plural, =1 {One item} other {# items}}'; // =0 missing
      const result = service.validate(PLURAL_WITH_EXACT_CASES, translated);
      expect(result.valid).toBe(false);
      expect(result.errors.some((e) => e.includes('=0'))).toBe(true);
    });

    it('should return valid=true when all exact-value cases are present', () => {
      const result = service.validate(
        PLURAL_WITH_EXACT_CASES,
        PLURAL_WITH_EXACT_CASES,
      );
      expect(result.valid).toBe(true);
    });

    it('should return valid=false when plural offset differs', () => {
      const result = service.validate(
        PLURAL_WITH_OFFSET,
        PLURAL_WITH_OFFSET_WRONG_OFFSET,
      );
      expect(result.valid).toBe(false);
      expect(result.errors.some((e) => e.includes('offset'))).toBe(true);
    });

    it('should return valid=false with a descriptive error when translated ICU is syntactically invalid', () => {
      const result = service.validate(PLURAL_EN, INVALID_ICU);
      expect(result.valid).toBe(false);
      expect(result.errors.length).toBeGreaterThan(0);
      expect(result.errors[0]).toMatch(/invalid/i);
    });

    it('should return valid=false with a descriptive error when original ICU is syntactically invalid', () => {
      const result = service.validate(INVALID_ICU, PLURAL_EN);
      expect(result.valid).toBe(false);
      expect(result.errors.length).toBeGreaterThan(0);
      expect(result.errors[0]).toMatch(/parse/i);
    });
  });

  // ── repairQuoteEscaping ───────────────────────────────────────────────────

  describe('repairQuoteEscaping()', () => {
    it("should repair a single ICU-quoted '{name}' that lost escaping", () => {
      const { repaired, fixes } = service.repairQuoteEscaping(
        QUOTED_NAME_EN,
        QUOTED_NAME_DE_BROKEN,
      );
      expect(repaired).toBe(QUOTED_NAME_DE_FIXED);
      expect(fixes).toContain('{name}');
    });

    it("should repair '{placeholder}' that lost escaping", () => {
      const { repaired, fixes } = service.repairQuoteEscaping(
        QUOTED_PLACEHOLDER_EN,
        QUOTED_PLACEHOLDER_DE_BROKEN,
      );
      expect(repaired).toBe(QUOTED_PLACEHOLDER_DE_FIXED);
      expect(fixes).toContain('{placeholder}');
    });

    it("should repair multiple tokens ('{name}' and '{count}') in one string", () => {
      const { repaired, fixes } = service.repairQuoteEscaping(
        QUOTED_MULTI_EN,
        QUOTED_MULTI_DE_BROKEN,
      );
      expect(fixes).toContain('{name}');
      expect(fixes).toContain('{count}');
      expect(repaired).not.toContain('„{name}"');
      expect(repaired).not.toContain('„{count}"');
      expect(repaired).toContain("'{name}'");
      expect(repaired).toContain("'{count}'");
    });

    it('should NOT touch real variables that exist in both original and translation', () => {
      const { repaired, fixes } = service.repairQuoteEscaping(
        REAL_VARIABLE_EN,
        REAL_VARIABLE_DE,
      );
      expect(repaired).toBe(REAL_VARIABLE_DE);
      expect(fixes).toHaveLength(0);
    });

    it('should NOT touch a translation that already has correct ICU escaping', () => {
      const { repaired, fixes } = service.repairQuoteEscaping(
        QUOTED_NAME_EN,
        QUOTED_NAME_DE_FIXED,
      );
      expect(repaired).toBe(QUOTED_NAME_DE_FIXED);
      expect(fixes).toHaveLength(0);
    });

    it('should return translation unchanged when original cannot be parsed', () => {
      const { repaired, fixes } = service.repairQuoteEscaping(
        INVALID_ICU,
        'some translation',
      );
      expect(repaired).toBe('some translation');
      expect(fixes).toHaveLength(0);
    });

    it('should return translation unchanged for plain text (no braces at all)', () => {
      const { repaired, fixes } = service.repairQuoteEscaping(
        PLAIN_TEXT,
        'Hallo, willkommen auf unserer Plattform!',
      );
      expect(repaired).toBe('Hallo, willkommen auf unserer Plattform!');
      expect(fixes).toHaveLength(0);
    });

    it('should handle mixed real variables and quoted literals', () => {
      const original = "Welcome {user}, your code is '{code}'.";
      const translated = 'Willkommen {user}, Ihr Code ist „{code}".';
      const { repaired, fixes } = service.repairQuoteEscaping(
        original,
        translated,
      );
      expect(fixes).toContain('{code}');
      expect(fixes).not.toContain('{user}');
      expect(repaired).toContain('{user}');
      expect(repaired).toContain("'{code}'");
    });
  });
});
