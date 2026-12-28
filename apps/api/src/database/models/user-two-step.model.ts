import { Column, DataType, Model, PrimaryKey, Table } from 'sequelize-typescript';

/** An account's authenticator app. No row: it was never set up. */
@Table({ tableName: 'user_two_step', timestamps: false })
export class UserTwoStep extends Model {
  @PrimaryKey
  @Column({ field: 'user_id', type: DataType.UUID, allowNull: false })
  declare userId: string;

  /** The shared secret, encrypted (`SecretBox`). */
  @Column({ field: 'secret_sealed', type: DataType.TEXT, allowNull: false })
  declare secretSealed: string;

  /** Null while it is being set up: signing in does not ask for a code yet. */
  @Column({ field: 'enabled_at', type: DataType.DATE, allowNull: true })
  declare enabledAt: Date | null;

  /** The 30-second step of the last code taken: that one and older ones are refused. */
  @Column({ field: 'last_used_step', type: DataType.INTEGER, allowNull: false, defaultValue: 0 })
  declare lastUsedStep: number;

  /** Tries since `attemptsSince`. A right code sets it back to 0. */
  @Column({ field: 'failed_attempts', type: DataType.INTEGER, allowNull: false, defaultValue: 0 })
  declare failedAttempts: number;

  @Column({
    field: 'attempts_since',
    type: DataType.DATE,
    allowNull: false,
    defaultValue: DataType.NOW,
  })
  declare attemptsSince: Date;
}
