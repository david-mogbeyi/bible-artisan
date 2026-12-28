import { Column, DataType, Model, PrimaryKey, Table } from 'sequelize-typescript';

/** A single-use code that stands in for the authenticator app. Deleted when used. */
@Table({ tableName: 'user_recovery_code', timestamps: false })
export class UserRecoveryCode extends Model {
  @PrimaryKey
  @Column({ field: 'user_id', type: DataType.UUID, allowNull: false })
  declare userId: string;

  /** SHA-256 of the user's id and the code. The code has 60 random bits. */
  @PrimaryKey
  @Column({ field: 'code_hash', type: DataType.TEXT, allowNull: false })
  declare codeHash: string;
}
