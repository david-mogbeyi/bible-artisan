import { Column, DataType, Model, PrimaryKey, Table } from 'sequelize-typescript';

/**
 * Hand-written model for `user_password` (migration 20261228160000): the password hash an account
 * signs in with, and the count that limits guessing. Mirrors the migration's columns, nullability
 * and defaults by hand (no codegen). Never the password itself. Identity owns this table.
 */
@Table({ tableName: 'user_password', timestamps: false })
export class UserPassword extends Model {
  @PrimaryKey
  @Column({ field: 'user_id', type: DataType.UUID, allowNull: false })
  declare userId: string;

  /** `scrypt$N$r$p$salt$hash` (see `password-hash.ts`); the prefix is CHECK-constrained. */
  @Column({ field: 'password_hash', type: DataType.TEXT, allowNull: false })
  declare passwordHash: string;

  /** Sign-in tries since `attemptsSince`; back to 0 on a successful sign-in or a new password. */
  @Column({ field: 'failed_attempts', type: DataType.INTEGER, allowNull: false, defaultValue: 0 })
  declare failedAttempts: number;

  @Column({
    field: 'attempts_since',
    type: DataType.DATE,
    allowNull: false,
    defaultValue: DataType.NOW,
  })
  declare attemptsSince: Date;

  @Column({
    field: 'updated_at',
    type: DataType.DATE,
    allowNull: false,
    defaultValue: DataType.NOW,
  })
  declare updatedAt: Date;
}
