import { OrderTranslationEntity } from './relational/entities/order-translation.entity';
import { TranslationCacheEntity } from './relational/entities/translation-cache.entity';

export const TRANSLATION_REPOSITORY = Symbol('TRANSLATION_REPOSITORY');

export interface TranslationRepository {
  // OrderTranslation methods
  createOrderTranslation(
    data: Partial<OrderTranslationEntity>,
  ): Promise<OrderTranslationEntity>;
  createOrderTranslationsBulk(
    data: Partial<OrderTranslationEntity>[],
  ): Promise<OrderTranslationEntity[]>;
  findOrderTranslationsByOrderId(
    orderId: number,
  ): Promise<OrderTranslationEntity[]>;
  findOrderTranslationsByOrderUUID(
    orderUUID: string,
  ): Promise<OrderTranslationEntity[]>;
  getLanguageStatusByOrderUUID(
    orderUUID: string,
  ): Promise<Array<{ language: string; total: number; translated: number }>>;
  updateOrderTranslation(
    id: number,
    data: Partial<OrderTranslationEntity>,
  ): Promise<OrderTranslationEntity>;
  countTranslationsByOrderId(
    orderId: number,
  ): Promise<{ total: number; translated: number }>;
  countTranslationsByOrderIdAndLanguage(
    orderId: number,
    language: string,
  ): Promise<number>;
  deleteOrderTranslationsByOrderUUID(orderUUID: string): Promise<void>;
  deleteOrderTranslationsByOrderUUIDAndLanguage(
    orderUUID: string,
    language: string,
  ): Promise<void>;

  findOrderTranslationsByOrderUUIDAndLanguage(
    orderUUID: string,
    language: string,
  ): Promise<OrderTranslationEntity[]>;
  findOrderTranslationsByKeys(
    orderUUID: string,
    language: string,
    keys: string[],
  ): Promise<OrderTranslationEntity[]>;
  updateOrderTranslationsBulk(
    updates: Array<{
      id: number;
      isTranslated: boolean;
      translationCacheId?: number;
    }>,
  ): Promise<void>;

  // TranslationCache methods
  findCacheByHashes(
    sourceHashes: string[],
    modelVersion: string,
  ): Promise<TranslationCacheEntity[]>;
  findCacheByHash(
    sourceHash: string,
    modelVersion: string,
  ): Promise<TranslationCacheEntity | null>;
  createCache(
    data: Partial<TranslationCacheEntity>,
  ): Promise<TranslationCacheEntity>;
  updateCacheTranslations(
    id: number,
    language: string,
    translation: string,
  ): Promise<void>;
  updateCacheTranslationsBulk(
    updates: Array<{ id: number; language: string; translation: string }>,
  ): Promise<void>;
  upsertCache(data: {
    sourceHash: string;
    sourceText: string;
    translations: Record<string, string>;
    modelVersion: string;
  }): Promise<TranslationCacheEntity>;
}
