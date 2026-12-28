import { Injectable } from '@nestjs/common';
import { NestedJsonHandlerService } from './nested-json-handler.service';

/**
 * Merges multiple namespace JSON files into a single flat JSON with
 * namespace-prefixed keys, and splits them back using a known namespace list.
 *
 * Separator `::` is used between namespace and the dot-notation key.
 * Splitting never blindly splits on `::` — it uses the known namespace list
 * from the order entity to match prefixes, handling user keys that contain `::`.
 */
@Injectable()
export class NamespaceMergeService {
  static readonly SEPARATOR = '::';

  constructor(private readonly nestedJsonHandler: NestedJsonHandlerService) {}

  /**
   * Merge multiple namespace files into a single flat JSON.
   * Each key becomes `namespace::dotNotation.key`.
   */
  merge(
    namespaceFiles: Map<string, Record<string, unknown>>,
  ): Record<string, string> {
    const result: Record<string, string> = {};

    for (const [namespace, content] of namespaceFiles) {
      const flat = this.nestedJsonHandler.flatten(content);
      for (const [key, value] of Object.entries(flat)) {
        result[`${namespace}${NamespaceMergeService.SEPARATOR}${key}`] = value;
      }
    }

    return result;
  }

  /**
   * Known-namespace-aware split. Uses the provided namespace list (from order entity)
   * to match key prefixes, avoiding false splits when user keys contain '::'.
   *
   * Namespaces are tried longest-first to handle cases where one namespace name
   * is a prefix of another (e.g. 'common' vs 'common-extra').
   */
  split(
    merged: Record<string, string>,
    knownNamespaces: string[],
  ): Map<string, Record<string, string>> {
    const result = new Map<string, Record<string, string>>();
    const sortedNamespaces = [...knownNamespaces].sort(
      (a, b) => b.length - a.length,
    );

    for (const [key, value] of Object.entries(merged)) {
      let matched = false;

      for (const namespace of sortedNamespaces) {
        const prefix = `${namespace}${NamespaceMergeService.SEPARATOR}`;
        if (key.startsWith(prefix)) {
          const originalKey = key.slice(prefix.length);
          if (!result.has(namespace)) {
            result.set(namespace, {});
          }
          result.get(namespace)![originalKey] = value;
          matched = true;
          break;
        }
      }

      if (!matched) {
        const fallback = '_default';
        if (!result.has(fallback)) {
          result.set(fallback, {});
        }
        result.get(fallback)![key] = value;
      }
    }

    return result;
  }
}
