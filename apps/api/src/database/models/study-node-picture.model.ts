import type { NodePicture } from '@bible-artisan/contracts';
import { Column, DataType, Model, PrimaryKey, Table, UpdatedAt } from 'sequelize-typescript';

/**
 * Hand-written model class for `study_node_picture`: the picture the user chose for a Scripture
 * node's block in the study scene. Presentation, not content, like `StudyNodePosition`. Declared
 * only in the migration's raw SQL, mirrored here by hand:
 * - PK (study_id, node_id): one picture per node; no row means the default one;
 * - composite FKs `(owner_id, study_id) -> study (owner_id, id)` and `(owner_id, study_id,
 *   node_id) -> study_node (owner_id, study_id, id)`, both ON DELETE CASCADE;
 * - CHECK: one of `NODE_PICTURES`.
 *
 * A soft-deleted node's row stays (a restore keeps its picture) and is never returned.
 */
@Table({ tableName: 'study_node_picture', timestamps: true, createdAt: false })
export class StudyNodePicture extends Model {
  @PrimaryKey
  @Column({ field: 'study_id', type: DataType.UUID, allowNull: false })
  declare studyId: string;

  @PrimaryKey
  @Column({ field: 'node_id', type: DataType.UUID, allowNull: false })
  declare nodeId: string;

  @Column({ field: 'owner_id', type: DataType.UUID, allowNull: false })
  declare ownerId: string;

  @Column({ type: DataType.TEXT, allowNull: false })
  declare picture: NodePicture;

  @UpdatedAt
  @Column({ field: 'updated_at', type: DataType.DATE, allowNull: false })
  declare updatedAt: Date;
}
