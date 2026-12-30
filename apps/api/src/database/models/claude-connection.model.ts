import { Column, DataType, Model, PrimaryKey, Table } from 'sequelize-typescript';

/** The key a chat with Claude reaches this account with (ADR 0003). No row: not connected. */
@Table({ tableName: 'claude_connection', timestamps: false })
export class ClaudeConnection extends Model {
  @PrimaryKey
  @Column({ field: 'user_id', type: DataType.UUID, allowNull: false })
  declare userId: string;

  /** SHA-256 of the key, which is shown once and never stored. */
  @Column({ field: 'key_hash', type: DataType.TEXT, allowNull: false })
  declare keyHash: string;

  @Column({
    field: 'connected_at',
    type: DataType.DATE,
    allowNull: false,
    defaultValue: DataType.NOW,
  })
  declare connectedAt: Date;

  @Column({ field: 'last_used_at', type: DataType.DATE, allowNull: true })
  declare lastUsedAt: Date | null;
}
