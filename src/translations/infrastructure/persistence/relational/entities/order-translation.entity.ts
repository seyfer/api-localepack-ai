import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  PrimaryGeneratedColumn,
  UpdateDateColumn,
} from 'typeorm';
import { EntityRelationalHelper } from '../../../../../utils/relational-entity-helper';
import { OrderEntity } from '../../../../../orders/infrastructure/persistence/relational/entities/order.entity';
import { TranslationCacheEntity } from './translation-cache.entity';

@Entity({ name: 'order_translations' })
@Index(['orderId', 'language', 'messageKey'], { unique: true })
export class OrderTranslationEntity extends EntityRelationalHelper {
  @PrimaryGeneratedColumn()
  id: number;

  @ManyToOne(() => OrderEntity, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'orderId' })
  order: OrderEntity;

  @Column()
  orderId: number;

  @Column({ type: 'uuid' })
  @Index()
  orderUUID: string;

  @Column({ type: String, length: 10 })
  @Index()
  language: string;

  @Column({ type: String })
  messageKey: string;

  @Column({ type: Boolean, default: false })
  isTranslated: boolean;

  @ManyToOne(() => TranslationCacheEntity, { nullable: true })
  @JoinColumn({ name: 'translationCacheId' })
  translationCache?: TranslationCacheEntity | null;

  @Column({ nullable: true })
  translationCacheId?: number | null;

  @CreateDateColumn()
  createdAt: Date;

  @UpdateDateColumn()
  updatedAt: Date;
}
