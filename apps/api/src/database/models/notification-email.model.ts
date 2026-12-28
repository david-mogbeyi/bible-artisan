import { Column, DataType, Model, PrimaryKey, Table } from 'sequelize-typescript';

export type NotificationEmailKind =
  | 'email_changed'
  | 'password_changed'
  | 'new_sign_in'
  | 'study_reminder'
  | 'two_step_on'
  | 'two_step_off'
  | 'google_connected'
  | 'google_disconnected';

/** An email waiting to be sent. Deleted once sent or given up on. */
@Table({ tableName: 'notification_email', timestamps: false })
export class NotificationEmail extends Model {
  /** Also the provider's idempotency key, so a retry never sends it twice. */
  @PrimaryKey
  @Column({ type: DataType.UUID, allowNull: false, defaultValue: DataType.UUIDV4 })
  declare id: string;

  @Column({ field: 'user_id', type: DataType.UUID, allowNull: false })
  declare userId: string;

  @Column({ type: DataType.TEXT, allowNull: false })
  declare kind: NotificationEmailKind;

  @Column({ type: DataType.TEXT, allowNull: false })
  declare recipient: string;

  /** What a new sign-in was called ("Chrome on Mac"), when the browser said. */
  @Column({ field: 'device_label', type: DataType.TEXT, allowNull: true })
  declare deviceLabel: string | null;

  @Column({ field: 'attempt_count', type: DataType.INTEGER, allowNull: false, defaultValue: 0 })
  declare attemptCount: number;

  @Column({
    field: 'next_attempt_at',
    type: DataType.DATE,
    allowNull: false,
    defaultValue: DataType.NOW,
  })
  declare nextAttemptAt: Date;

  @Column({
    field: 'created_at',
    type: DataType.DATE,
    allowNull: false,
    defaultValue: DataType.NOW,
  })
  declare createdAt: Date;
}
