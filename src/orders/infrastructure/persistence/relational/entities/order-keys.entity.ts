import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  PrimaryGeneratedColumn,
} from 'typeorm';
import { EntityRelationalHelper } from '../../../../../utils/relational-entity-helper';
import { OrderEntity } from './order.entity';

@Entity({ name: 'order_keys' })
export class OrderKeysEntity extends EntityRelationalHelper {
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

  // Store all keys from the uploaded file as PostgreSQL text array
  @Column({ type: 'text', array: true })
  keys: string[];

  @CreateDateColumn()
  createdAt: Date;
}
