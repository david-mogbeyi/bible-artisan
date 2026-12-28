export interface EmailMessage {
  to: string;
  subject: string;
  text: string;
}

/** Sends one plain-text email. Null in the container when no email service is set up. */
export interface EmailSender {
  /** Throws when it was not accepted. The same `idempotencyKey` never sends twice. */
  send(message: EmailMessage, idempotencyKey: string): Promise<void>;
}

export const EMAIL_SENDER = Symbol('EMAIL_SENDER');

/** The provider did not accept it. Carries the status alone: its text could quote the address. */
export class EmailNotSentError extends Error {
  constructor(readonly status: number | null) {
    super('The email service did not accept the email');
    this.name = 'EmailNotSentError';
  }
}
