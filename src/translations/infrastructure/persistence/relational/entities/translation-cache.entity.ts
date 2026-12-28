import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  PrimaryGeneratedColumn,
  UpdateDateColumn,
} from 'typeorm';
import { EntityRelationalHelper } from '../../../../../utils/relational-entity-helper';

@Entity({ name: 'translation_cache' })
@Index(['sourceHash', 'modelVersion'], { unique: true })
export class TranslationCacheEntity extends EntityRelationalHelper {
  @PrimaryGeneratedColumn()
  id: number;

  // SHA256 hash of the English source text (for cache lookup)
  @Column({ type: String, length: 64 })
  @Index()
  sourceHash: string;

  // Original English source text (for debugging/reference)
  @Column({ type: 'text' })
  sourceText: string;

  // JSONB object with translations per language
  // { "ar": "Arabic translation", "de": "German translation", ... }
  // New languages are added as they are translated
  @Column({ type: 'jsonb', default: {} })
  translations: Record<string, string>;

  // Model version used for translation
  @Column({ type: String, length: 50 })
  modelVersion: string;

  @CreateDateColumn()
  createdAt: Date;

  @UpdateDateColumn()
  updatedAt: Date;
}
