import { beforeEach, describe, expect, it } from 'vitest';
import { Test, TestingModule } from '@nestjs/testing';
import { NamespaceMergeService } from '../../../src/workers/services/namespace-merge.service';
import { NestedJsonHandlerService } from '../../../src/workers/services/nested-json-handler.service';

describe('NamespaceMergeService', () => {
  let service: NamespaceMergeService;

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [NamespaceMergeService, NestedJsonHandlerService],
    }).compile();

    module.useLogger(false);
    service = module.get<NamespaceMergeService>(NamespaceMergeService);
  });

  it('should be defined', () => {
    expect(service).toBeDefined();
  });

  describe('SEPARATOR', () => {
    it('should be ::', () => {
      expect(NamespaceMergeService.SEPARATOR).toBe('::');
    });
  });

  describe('merge()', () => {
    it('should merge multiple namespace files into a single flat JSON with :: separator', () => {
      const files = new Map<string, Record<string, unknown>>([
        ['en', { a: 'one' }],
        ['fr', { b: 'deux' }],
      ]);

      const merged = service.merge(files);

      expect(merged).toEqual({
        'en::a': 'one',
        'fr::b': 'deux',
      });
    });

    it('should preserve all key-value pairs', () => {
      const files = new Map<string, Record<string, unknown>>([
        ['ns1', { x: '1', y: '2', z: '3' }],
        ['ns2', { a: 'alpha', b: 'beta' }],
      ]);

      const merged = service.merge(files);

      expect(Object.keys(merged).sort()).toEqual(
        ['ns1::x', 'ns1::y', 'ns1::z', 'ns2::a', 'ns2::b'].sort(),
      );
      expect(merged['ns1::x']).toBe('1');
      expect(merged['ns1::y']).toBe('2');
      expect(merged['ns1::z']).toBe('3');
      expect(merged['ns2::a']).toBe('alpha');
      expect(merged['ns2::b']).toBe('beta');
    });

    it('should handle empty namespaces', () => {
      const files = new Map<string, Record<string, unknown>>([
        ['empty', {}],
        ['filled', { k: 'v' }],
      ]);

      const merged = service.merge(files);

      expect(merged).toEqual({ 'filled::k': 'v' });
    });

    it('should handle single namespace', () => {
      const files = new Map<string, Record<string, unknown>>([
        ['only', { title: 'Hello' }],
      ]);

      expect(service.merge(files)).toEqual({ 'only::title': 'Hello' });
    });

    it('should flatten nested keys in namespace files', () => {
      const files = new Map<string, Record<string, unknown>>([
        [
          'app',
          {
            HomePage: { title: 'Welcome', cta: 'Go' },
            nested: { deep: { leaf: 'value' } },
          },
        ],
      ]);

      const merged = service.merge(files);

      expect(merged).toEqual({
        'app::HomePage.title': 'Welcome',
        'app::HomePage.cta': 'Go',
        'app::nested.deep.leaf': 'value',
      });
    });
  });

  describe('split()', () => {
    it('should split merged JSON back into namespaces using known namespace list', () => {
      const merged: Record<string, string> = {
        'en::a': '1',
        'fr::b': '2',
      };

      const out = service.split(merged, ['en', 'fr']);

      expect(out.get('en')).toEqual({ a: '1' });
      expect(out.get('fr')).toEqual({ b: '2' });
    });

    it('should return keys without namespace prefix', () => {
      const merged: Record<string, string> = {
        'namespace::foo.bar': 'baz',
      };

      const out = service.split(merged, ['namespace']);

      expect(out.get('namespace')).toEqual({ 'foo.bar': 'baz' });
      expect(out.get('namespace')).not.toHaveProperty('namespace::foo.bar');
    });

    it('should handle namespace names that contain the separator', () => {
      const ns = 'foo::bar';
      const merged: Record<string, string> = {
        [`${ns}::mykey`]: 'val',
      };

      const out = service.split(merged, [ns]);

      expect(out.get(ns)).toEqual({ mykey: 'val' });
      expect(out.has('_default')).toBe(false);
    });

    it('should fall back to _default for keys with no matching namespace', () => {
      const merged: Record<string, string> = {
        'orphan::key': 'x',
        no_ns_prefix: 'y',
      };

      const out = service.split(merged, ['en']);

      expect(out.get('_default')).toEqual({
        'orphan::key': 'x',
        no_ns_prefix: 'y',
      });
    });

    it('should use longest-match-first when a shorter namespace is a prefix of a longer one', () => {
      const merged: Record<string, string> = {
        'common::only': 'short',
        'common-extra::only': 'long',
      };

      const out = service.split(merged, ['common', 'common-extra']);

      expect(out.get('common')).toEqual({ only: 'short' });
      expect(out.get('common-extra')).toEqual({ only: 'long' });
    });
  });

  describe('merge() then split() roundtrip', () => {
    it('should return original per-namespace flat key data', () => {
      const files = new Map<string, Record<string, unknown>>([
        ['en', { a: '1', nested: { b: '2' } }],
        ['fr', { c: '3' }],
      ]);

      const merged = service.merge(files);
      const split = service.split(merged, ['en', 'fr']);

      expect(split.get('en')).toEqual({ a: '1', 'nested.b': '2' });
      expect(split.get('fr')).toEqual({ c: '3' });
    });
  });
});
