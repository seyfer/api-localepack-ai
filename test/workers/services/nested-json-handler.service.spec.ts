import { beforeEach, describe, it, expect } from 'vitest';
import { Test, TestingModule } from '@nestjs/testing';
import { NestedJsonHandlerService } from '../../../src/workers/services/nested-json-handler.service';

describe('NestedJsonHandlerService', () => {
  let service: NestedJsonHandlerService;

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [NestedJsonHandlerService],
    }).compile();

    module.useLogger(false);
    service = module.get<NestedJsonHandlerService>(NestedJsonHandlerService);
  });

  it('should be defined', () => {
    expect(service).toBeDefined();
  });

  // ── flatten ────────────────────────────────────────────────────────────────

  describe('flatten()', () => {
    it('should return a flat object unchanged (keys without dots)', () => {
      const input = { title: 'Hello', cta: 'Click me' };
      expect(service.flatten(input)).toEqual({
        title: 'Hello',
        cta: 'Click me',
      });
    });

    it('should flatten one level of nesting to dot-notation', () => {
      const input = { HomePage: { title: 'Welcome', cta: 'Start' } };
      expect(service.flatten(input)).toEqual({
        'HomePage.title': 'Welcome',
        'HomePage.cta': 'Start',
      });
    });

    it('should flatten deeply nested objects', () => {
      const input = { a: { b: { c: 'deep' } } };
      expect(service.flatten(input)).toEqual({ 'a.b.c': 'deep' });
    });

    it('should handle multiple namespaces in the same object', () => {
      const input = {
        HomePage: { title: 'Home' },
        AboutPage: { title: 'About' },
      };
      expect(service.flatten(input)).toEqual({
        'HomePage.title': 'Home',
        'AboutPage.title': 'About',
      });
    });

    it('should preserve ICU plural strings as-is (no mutation)', () => {
      const icu = '{count, plural, one {# item} other {# items}}';
      const input = { Common: { items: icu } };
      expect(service.flatten(input)).toEqual({ 'Common.items': icu });
    });

    it('should coerce non-string primitives to string', () => {
      const input = {
        count: 42 as unknown as string,
        flag: true as unknown as string,
      };
      const result = service.flatten(input);
      expect(result['count']).toBe('42');
      expect(result['flag']).toBe('true');
    });

    it('should skip null and undefined values', () => {
      const input = { a: null, b: undefined, c: 'keep' } as Record<
        string,
        unknown
      >;
      const result = service.flatten(input);
      expect(result['a']).toBeUndefined();
      expect(result['b']).toBeUndefined();
      expect(result['c']).toBe('keep');
    });

    it('should return empty object for empty input', () => {
      expect(service.flatten({})).toEqual({});
    });
  });

  // ── unflatten ──────────────────────────────────────────────────────────────

  describe('unflatten()', () => {
    it('should return flat key-value pairs unchanged (no dots in keys)', () => {
      const input = { title: 'Hello', cta: 'Click me' };
      expect(service.unflatten(input)).toEqual({
        title: 'Hello',
        cta: 'Click me',
      });
    });

    it('should rebuild one level of nesting from dot-notation keys', () => {
      const input = { 'HomePage.title': 'Welcome', 'HomePage.cta': 'Start' };
      expect(service.unflatten(input)).toEqual({
        HomePage: { title: 'Welcome', cta: 'Start' },
      });
    });

    it('should rebuild deep nesting from dot-notation keys', () => {
      const input = { 'a.b.c': 'deep' };
      expect(service.unflatten(input)).toEqual({ a: { b: { c: 'deep' } } });
    });

    it('should handle sibling keys under the same parent', () => {
      const input = {
        'Page.title': 'Title',
        'Page.subtitle': 'Subtitle',
        'Page.cta': 'Go',
      };
      expect(service.unflatten(input)).toEqual({
        Page: { title: 'Title', subtitle: 'Subtitle', cta: 'Go' },
      });
    });

    it('should handle multiple top-level namespaces', () => {
      const input = {
        'Home.title': 'Home',
        'About.title': 'About',
      };
      expect(service.unflatten(input)).toEqual({
        Home: { title: 'Home' },
        About: { title: 'About' },
      });
    });

    it('should return empty object for empty input', () => {
      expect(service.unflatten({})).toEqual({});
    });
  });

  // ── round-trip ─────────────────────────────────────────────────────────────

  describe('flatten() + unflatten() round-trip', () => {
    it('should round-trip a simple nested object', () => {
      const original = {
        HomePage: { title: 'Welcome', cta: 'Start' },
        Common: { save: 'Save', cancel: 'Cancel' },
      };
      const flat = service.flatten(original);
      const restored = service.unflatten(flat);
      expect(restored).toEqual(original);
    });

    it('should round-trip a deeply nested object', () => {
      const original = { a: { b: { c: { d: 'leaf' } } } };
      const flat = service.flatten(original);
      const restored = service.unflatten(flat);
      expect(restored).toEqual(original);
    });

    it('should round-trip a next-intl file with ICU strings', () => {
      const original = {
        HomePage: {
          title: 'Welcome',
          items: '{count, plural, one {# item} other {# items}}',
          greeting: 'Hello {name}',
        },
      };
      const flat = service.flatten(original);
      const restored = service.unflatten(flat);
      expect(restored).toEqual(original);
    });
  });

  // ── getDepth ───────────────────────────────────────────────────────────────

  describe('getDepth()', () => {
    it('should return 0 for a string primitive', () => {
      expect(service.getDepth('text')).toBe(0);
    });

    it('should return 0 for null', () => {
      expect(service.getDepth(null)).toBe(0);
    });

    it('should return 1 for a flat object', () => {
      expect(service.getDepth({ a: 'x', b: 'y' })).toBe(1);
    });

    it('should return 2 for one level of nesting', () => {
      expect(service.getDepth({ ns: { key: 'value' } })).toBe(2);
    });

    it('should return the maximum depth across branches', () => {
      const obj = {
        shallow: 'text',
        deep: { level2: { level3: 'leaf' } },
        mid: { child: 'text' },
      };
      expect(service.getDepth(obj)).toBe(3);
    });

    it('should return 0 for empty object', () => {
      expect(service.getDepth({})).toBe(0);
    });
  });

  // ── extractStrings ─────────────────────────────────────────────────────────

  describe('extractStrings()', () => {
    it('should return flat key-value pairs with dot-notation keys', () => {
      const input = { HomePage: { title: 'Welcome', cta: 'Go' } };
      const result = service.extractStrings(input);
      expect(result).toEqual(
        expect.arrayContaining([
          { key: 'HomePage.title', value: 'Welcome' },
          { key: 'HomePage.cta', value: 'Go' },
        ]),
      );
      expect(result).toHaveLength(2);
    });

    it('should return empty array for empty input', () => {
      expect(service.extractStrings({})).toEqual([]);
    });

    it('should preserve ICU string values', () => {
      const icu = '{count, plural, one {# item} other {# items}}';
      const input = { ns: { count: icu } };
      const result = service.extractStrings(input);
      expect(result).toContainEqual({ key: 'ns.count', value: icu });
    });
  });

  // ── rebuildFromTranslations ────────────────────────────────────────────────

  describe('rebuildFromTranslations()', () => {
    it('should replace all leaf values with their translations', () => {
      const original = { HomePage: { title: 'Welcome', cta: 'Start' } };
      const translations = {
        'HomePage.title': 'Willkommen',
        'HomePage.cta': 'Loslegen',
      };
      const result = service.rebuildFromTranslations(original, translations);
      expect(result).toEqual({
        HomePage: { title: 'Willkommen', cta: 'Loslegen' },
      });
    });

    it('should fall back to the original value for missing translations', () => {
      const original = { ns: { a: 'Hello', b: 'World' } };
      const translations = { 'ns.a': 'Hallo' }; // 'ns.b' missing
      const result = service.rebuildFromTranslations(original, translations);
      expect(result).toEqual({ ns: { a: 'Hallo', b: 'World' } });
    });

    it('should preserve the original nested structure', () => {
      const original = {
        Home: { hero: { title: 'Hi', sub: 'There' } },
        Footer: { copy: '© 2025' },
      };
      const translations = {
        'Home.hero.title': 'Hallo',
        'Home.hero.sub': 'Da',
        'Footer.copy': '© 2025',
      };
      const result = service.rebuildFromTranslations(original, translations);
      expect(result).toEqual({
        Home: { hero: { title: 'Hallo', sub: 'Da' } },
        Footer: { copy: '© 2025' },
      });
    });

    it('should return all original values when translations map is empty', () => {
      const original = { ns: { key: 'value' } };
      const result = service.rebuildFromTranslations(original, {});
      expect(result).toEqual(original);
    });
  });
});
