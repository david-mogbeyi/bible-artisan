import type { PublicationChoices, PublishedStudy } from '@bible-artisan/contracts';
import {
  Column,
  CreatedAt,
  DataType,
  Model,
  PrimaryKey,
  Table,
  UpdatedAt,
} from 'sequelize-typescript';

/** Which stored rows the published copy's own ids stand for: `n1` is `nodes[0]`, and so on. */
export interface PublicationSources {
  nodes: string[];
  links: string[];
  steps: string[];
}

/**
 * Hand-written model class for `study_publication` (ADR 0004): one study's sharing choices and,
 * while it is published, the copy strangers read. Declared only in the migration's raw SQL,
 * mirrored here by hand:
 * - UNIQUE `study_id` (one row per study) and `public_id`;
 * - composite FK `(owner_id, study_id) -> study (owner_id, id)`, cascading;
 * - CHECK: `snapshot`, `snapshotSources`, `publicId` and `publishedAt` are all set or all null, and
 *   a published row has `firstPublishedAt`; `publicId` is 22 base64url characters.
 *
 * `choices` and `snapshotSources` are private. `publicId` opens the copy to anyone, so it is never
 * logged or put in an event. Only `PublicationService` reads and writes this table.
 */
@Table({ tableName: 'study_publication', timestamps: true })
export class StudyPublication extends Model {
  @PrimaryKey
  @Column({ type: DataType.UUID, allowNull: false, defaultValue: DataType.UUIDV4 })
  declare id: string;

  @Column({ field: 'study_id', type: DataType.UUID, allowNull: false })
  declare studyId: string;

  @Column({ field: 'owner_id', type: DataType.UUID, allowNull: false })
  declare ownerId: string;

  @Column({ type: DataType.JSONB, allowNull: false })
  declare choices: PublicationChoices;

  @Column({ type: DataType.JSONB, allowNull: true })
  declare snapshot: PublishedStudy | null;

  @Column({ field: 'snapshot_sources', type: DataType.JSONB, allowNull: true })
  declare snapshotSources: PublicationSources | null;

  @Column({ field: 'public_id', type: DataType.TEXT, allowNull: true })
  declare publicId: string | null;

  /** When the copy being served was published (database clock); null while unpublished. */
  @Column({ field: 'published_at', type: DataType.DATE, allowNull: true })
  declare publishedAt: Date | null;

  /** When the study was first published; kept after unpublishing. */
  @Column({ field: 'first_published_at', type: DataType.DATE, allowNull: true })
  declare firstPublishedAt: Date | null;

  @Column({ type: DataType.INTEGER, allowNull: false, defaultValue: 1 })
  declare revision: number;

  @CreatedAt
  @Column({ field: 'created_at', type: DataType.DATE, allowNull: false })
  declare createdAt: Date;

  @UpdatedAt
  @Column({ field: 'updated_at', type: DataType.DATE, allowNull: false })
  declare updatedAt: Date;
}
