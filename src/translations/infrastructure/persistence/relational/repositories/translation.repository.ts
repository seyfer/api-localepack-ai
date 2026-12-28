import { Injectable, Logger } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { In, Repository } from 'typeorm';
import { OrderTranslationEntity } from '../entities/order-translation.entity';
import { TranslationCacheEntity } from '../entities/translation-cache.entity';
import { TranslationRepository as TranslationRepositoryInterface } from '../../translation.repository';

/**
 * Maximum records per INSERT batch.
 * Each OrderTranslation has ~5 bind parameters; 500 × 5 = 2 500,
 * well under PostgreSQL's 65 535 parameter limit.
 */
const BULK_INSERT_BATCH_SIZE = 500;

@Injectable()
export class TranslationRepository implements TranslationRepositoryInterface {
  private readonly logger = new Logger(TranslationRepository.name);

  constructor(
    @InjectRepository(OrderTranslationEntity)
    private readonly orderTranslationRepository: Repository<OrderTranslationEntity>,
    @InjectRepository(TranslationCacheEntity)
    private readonly translationCacheRepository: Repository<TranslationCacheEntity>,
  ) {}

  // OrderTranslation methods
  async createOrderTranslation(
    data: Partial<OrderTranslationEntity>,
  ): Promise<OrderTranslationEntity> {
    const entity = this.orderTranslationRepository.create(data);
    return this.orderTranslationRepository.save(entity);
  }

  async createOrderTranslationsBulk(
    data: Partial<OrderTranslationEntity>[],
  ): Promise<OrderTranslationEntity[]> {
    if (data.length === 0) {
      return [];
    }

    // Split into batches to avoid exceeding PostgreSQL's parameter limit
    const results: OrderTranslationEntity[] = [];

    for (let i = 0; i < data.length; i += BULK_INSERT_BATCH_SIZE) {
      const batch = data.slice(i, i + BULK_INSERT_BATCH_SIZE);
      const entities = this.orderTranslationRepository.create(batch);
      const saved = await this.orderTranslationRepository.save(entities);
      results.push(...saved);
    }

    this.logger.log(
      `Bulk inserted ${results.length} OrderTranslation records in ${Math.ceil(data.length / BULK_INSERT_BATCH_SIZE)} batches`,
    );

    return results;
  }

  async findOrderTranslationsByOrderId(
    orderId: number,
  ): Promise<OrderTranslationEntity[]> {
    return this.orderTranslationRepository.find({
      where: { orderId },
      relations: ['translationCache'],
    });
  }

  async findOrderTranslationsByOrderUUID(
    orderUUID: string,
  ): Promise<OrderTranslationEntity[]> {
    return this.orderTranslationRepository.find({
      where: { orderUUID },
      relations: ['translationCache'],
    });
  }

  async findOrderTranslationsByOrderUUIDAndLanguage(
    orderUUID: string,
    language: string,
  ): Promise<OrderTranslationEntity[]> {
    return this.orderTranslationRepository.find({
      where: { orderUUID, language },
    });
  }

  async findOrderTranslationsByKeys(
    orderUUID: string,
    language: string,
    keys: string[],
  ): Promise<OrderTranslationEntity[]> {
    if (keys.length === 0) return [];
    return this.orderTranslationRepository.find({
      where: { orderUUID, language, messageKey: In(keys) },
    });
  }

  async getLanguageStatusByOrderUUID(
    orderUUID: string,
  ): Promise<Array<{ language: string; total: number; translated: number }>> {
    const results = await this.orderTranslationRepository
      .createQueryBuilder('ot')
      .select('ot.language', 'language')
      .addSelect('COUNT(*)::int', 'total')
      .addSelect(
        'SUM(CASE WHEN ot.isTranslated THEN 1 ELSE 0 END)::int',
        'translated',
      )
      .where('ot.orderUUID = :orderUUID', { orderUUID })
      .groupBy('ot.language')
      .getRawMany();

    return results;
  }

  async updateOrderTranslationsBulk(
    updates: Array<{
      id: number;
      isTranslated: boolean;
      translationCacheId?: number;
    }>,
  ): Promise<void> {
    if (updates.length === 0) return;

    // Group by translationCacheId to batch updates
    const byCache = new Map<number | undefined, number[]>();
    for (const u of updates) {
      const key = u.translationCacheId;
      if (!byCache.has(key)) byCache.set(key, []);
      byCache.get(key)!.push(u.id);
    }

    for (const [cacheId, ids] of byCache) {
      await this.orderTranslationRepository
        .createQueryBuilder()
        .update()
        .set({
          isTranslated: true,
          ...(cacheId !== undefined && { translationCacheId: cacheId }),
        })
        .whereInIds(ids)
        .execute();
    }
  }

  async updateOrderTranslation(
    id: number,
    data: Partial<OrderTranslationEntity>,
  ): Promise<OrderTranslationEntity> {
    await this.orderTranslationRepository.update(id, data);
    const updated = await this.orderTranslationRepository.findOne({
      where: { id },
    });
    if (!updated) {
      throw new Error(`OrderTranslation with id ${id} not found`);
    }
    return updated;
  }

  async countTranslationsByOrderId(
    orderId: number,
  ): Promise<{ total: number; translated: number }> {
    const result = await this.orderTranslationRepository
      .createQueryBuilder('ot')
      .select('COUNT(*)::int', 'total')
      .addSelect(
        'SUM(CASE WHEN ot.isTranslated THEN 1 ELSE 0 END)::int',
        'translated',
      )
      .where('ot.orderId = :orderId', { orderId })
      .getRawOne();

    return {
      total: result?.total ?? 0,
      translated: result?.translated ?? 0,
    };
  }

  async countTranslationsByOrderIdAndLanguage(
    orderId: number,
    language: string,
  ): Promise<number> {
    const result = await this.orderTranslationRepository
      .createQueryBuilder('ot')
      .select('COUNT(*)::int', 'total')
      .where('ot.orderId = :orderId AND ot.language = :language', {
        orderId,
        language,
      })
      .getRawOne();

    return result?.total ?? 0;
  }

  async deleteOrderTranslationsByOrderUUID(orderUUID: string): Promise<void> {
    await this.orderTranslationRepository.delete({ orderUUID });
  }

  async deleteOrderTranslationsByOrderUUIDAndLanguage(
    orderUUID: string,
    language: string,
  ): Promise<void> {
    await this.orderTranslationRepository.delete({ orderUUID, language });
  }

  // TranslationCache methods
  async findCacheByHash(
    sourceHash: string,
    modelVersion: string,
  ): Promise<TranslationCacheEntity | null> {
    return this.translationCacheRepository.findOne({
      where: { sourceHash, modelVersion },
    });
  }

  async findCacheByHashes(
    sourceHashes: string[],
    modelVersion: string,
  ): Promise<TranslationCacheEntity[]> {
    if (sourceHashes.length === 0) return [];
    return this.translationCacheRepository.find({
      where: { sourceHash: In(sourceHashes), modelVersion },
    });
  }

  async createCache(
    data: Partial<TranslationCacheEntity>,
  ): Promise<TranslationCacheEntity> {
    const entity = this.translationCacheRepository.create(data);
    return this.translationCacheRepository.save(entity);
  }

  async updateCacheTranslations(
    id: number,
    language: string,
    translation: string,
  ): Promise<void> {
    // Use raw query for atomic JSONB update
    await this.translationCacheRepository.query(
      `UPDATE translation_cache
       SET translations = jsonb_set(translations, $1, $2::jsonb),
           "updatedAt" = NOW()
       WHERE id = $3`,
      [`{${language}}`, JSON.stringify(translation), id],
    );
  }

  async updateCacheTranslationsBulk(
    updates: Array<{ id: number; language: string; translation: string }>,
  ): Promise<void> {
    if (updates.length === 0) return;
    await this.translationCacheRepository.manager.transaction(async (em) => {
      for (const { id, language, translation } of updates) {
        await em.query(
          `UPDATE translation_cache
           SET translations = jsonb_set(translations, $1, $2::jsonb),
               "updatedAt" = NOW()
           WHERE id = $3
             AND (translations->$4 IS NULL OR translations->>$4 IS DISTINCT FROM $5)`,
          [
            `{${language}}`,
            JSON.stringify(translation),
            id,
            language,
            translation,
          ],
        );
      }
    });
  }

  async upsertCache(data: {
    sourceHash: string;
    sourceText: string;
    translations: Record<string, string>;
    modelVersion: string;
  }): Promise<TranslationCacheEntity> {
    const result = await this.translationCacheRepository.query(
      `INSERT INTO translation_cache ("sourceHash", "sourceText", translations, "modelVersion", "createdAt", "updatedAt")
       VALUES ($1, $2, $3::jsonb, $4, NOW(), NOW())
       ON CONFLICT ("sourceHash", "modelVersion")
       DO UPDATE SET translations = translation_cache.translations || $3::jsonb,
                     "updatedAt" = NOW()
       RETURNING *`,
      [
        data.sourceHash,
        data.sourceText,
        JSON.stringify(data.translations),
        data.modelVersion,
      ],
    );
    return result[0];
  }
}
