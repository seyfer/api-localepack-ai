import {
  Column,
  CreateDateColumn,
  DeleteDateColumn,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  PrimaryGeneratedColumn,
  UpdateDateColumn,
} from 'typeorm';
import { EntityRelationalHelper } from '../../../../../utils/relational-entity-helper';
import { UserEntity } from '../../../../../users/infrastructure/persistence/relational/entities/user.entity';
import { OrderStatus } from '../../../../domain/order-status.enum';
import { FormatType } from '../../../../domain/format-type.enum';
import { FileFormat } from '../../../../domain/file-format.enum';
import { OutputStructure } from '../../../../domain/output-structure.enum';

/**
 * Order entity for translation orders.
 *
 * Derived paths (not stored):
 * - sourceFilePath: `{uuid}/{sourceLanguage}.json` in bucket `user_upload`
 * - zipPath: `{uuid}/localepack.zip` in bucket `ready_pack`
 * - baseFee: Use PRICING.BASE_FEE constant
 * - keyCount: Derived from order_keys.keys array length
 */
@Entity({ name: 'orders' })
export class OrderEntity extends EntityRelationalHelper {
  @PrimaryGeneratedColumn()
  id: number;

  @Column({ type: 'uuid', unique: true })
  @Index()
  uuid: string;

  @Column({ type: 'varchar', default: OrderStatus.CREATED })
  @Index()
  status: OrderStatus;

  // User relationship (minimal account created from email)
  @ManyToOne(() => UserEntity, { nullable: true })
  @JoinColumn({ name: 'userId' })
  user?: UserEntity | null;

  @Column({ nullable: true })
  userId?: number | null;

  // Email (required for checkout, used for notifications)
  @Column({ type: String })
  @Index()
  email: string;

  // Source language (detected or default 'en')
  // Used to derive source file path: {uuid}/{sourceLanguage}.json
  @Column({ type: String, default: 'en' })
  sourceLanguage: string;

  // Target languages selected by user (e.g., ['de', 'fr', 'es'])
  @Column({ type: 'text', array: true, nullable: true })
  targetLanguages?: string[] | null;

  @Column({ type: String, nullable: true })
  extensionName?: string | null;

  @Column({ type: Boolean, default: true })
  translateExtensionName: boolean;

  // Token count for pricing
  @Column({ type: 'int', nullable: true })
  tokenCount?: number | null;

  // Price per language (calculated from tokens)
  @Column({ type: 'decimal', precision: 10, scale: 4, nullable: true })
  pricePerLanguage?: string | null;

  // Total price (baseFee + pricePerLanguage * languageCount + priorityFee)
  @Column({ type: 'decimal', precision: 10, scale: 2, nullable: true })
  totalPrice?: string | null;

  @Column({ type: Boolean, default: false })
  hasPriority: boolean;

  // Payment
  @Column({ type: String, nullable: true })
  stripeSessionId?: string | null;

  @Column({ type: String, nullable: true })
  stripePaymentIntentId?: string | null;

  @Column({ type: 'timestamptz', nullable: true })
  paidAt?: Date | null;

  // Result - isZipReady indicates the zip is available at derived path
  @Column({ type: Boolean, default: false })
  isZipReady: boolean;

  @Column({ type: 'timestamptz', nullable: true })
  completedAt?: Date | null;

  @Column({ type: String, nullable: true })
  errorMessage?: string | null;

  @Column({ type: 'timestamptz', nullable: true })
  downloadedAt?: Date | null;

  // Format type (auto-detected from uploaded file)
  @Column({ type: 'varchar', length: 50, default: FormatType.CHROME })
  formatType: FormatType;

  // File format (json or yaml) — determines parsing and serialization
  @Column({ type: 'varchar', length: 10, default: FileFormat.JSON })
  fileFormat: FileFormat;

  // Nesting depth of the uploaded JSON (1 = flat, 2+ = nested)
  @Column({ type: 'int', default: 1 })
  nestingDepth: number;

  // Whether the file contains ICU plural/select messages
  @Column({ type: Boolean, default: false })
  hasICU: boolean;

  // Whether the file contains plural keys or ICU plural patterns
  @Column({ type: Boolean, default: false })
  hasPluralisation: boolean;

  // Output structure for the ZIP archive
  @Column({ type: 'varchar', length: 100, nullable: true })
  outputStructure?: OutputStructure | null;

  // Namespace names for multi-file i18next uploads
  @Column({ type: 'jsonb', nullable: true })
  namespaces?: string[] | null;

  @Column({ type: 'timestamptz', nullable: true })
  canceledAt?: Date | null;

  // Abandoned cart tracking
  @Column({ type: Boolean, default: false })
  abandonedCartReminderSent: boolean;

  // Timestamps
  @CreateDateColumn()
  createdAt: Date;

  @UpdateDateColumn()
  updatedAt: Date;

  @DeleteDateColumn()
  deletedAt?: Date | null;
}
