import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  ManyToOne,
  PrimaryGeneratedColumn,
} from 'typeorm';
import { UserEntity } from '../../../../../users/infrastructure/persistence/relational/entities/user.entity';
import { EntityRelationalHelper } from '../../../../../utils/relational-entity-helper';
import { ActivityType } from '../../../../domain/activity-log';

@Entity({
  name: 'activity_log',
})
export class ActivityLogEntity extends EntityRelationalHelper {
  @PrimaryGeneratedColumn()
  id: number;

  @ManyToOne(() => UserEntity, {
    eager: true,
    nullable: true,
  })
  @Index()
  user?: UserEntity | null;

  @Column({ type: 'varchar' })
  @Index()
  action: ActivityType;

  @Column({ type: String, nullable: true })
  ipAddress?: string | null;

  @Column({ type: String, nullable: true })
  userAgent?: string | null;

  @Column({ type: 'jsonb', nullable: true })
  metadata?: Record<string, unknown> | null;

  @CreateDateColumn()
  @Index()
  createdAt: Date;
}
