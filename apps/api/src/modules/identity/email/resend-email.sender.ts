import { type EmailMessage, EmailNotSentError, type EmailSender } from './email-sender';

export interface ResendConfig {
  apiKey: string;
  from: string;
  replyTo: string | undefined;
}

const ENDPOINT = 'https://api.resend.com/emails';
const REQUEST_TIMEOUT_MS = 10_000;

/**
 * Resend (https://resend.com/docs/api-reference/emails/send-email, checked 2026-12-28). It keeps
 * an `Idempotency-Key` for 24 hours, as long as the outbox keeps trying. Every refusal is retried
 * alike: its 400s mix a bad address with a bad API key, and a notice must outlive the second.
 */
export class ResendEmailSender implements EmailSender {
  constructor(
    private readonly config: ResendConfig,
    private readonly fetchFn: typeof fetch = fetch,
  ) {}

  async send({ to, subject, text }: EmailMessage, idempotencyKey: string): Promise<void> {
    let response: Response;
    try {
      response = await this.fetchFn(ENDPOINT, {
        method: 'POST',
        headers: {
          authorization: `Bearer ${this.config.apiKey}`,
          'content-type': 'application/json',
          'idempotency-key': idempotencyKey,
        },
        body: JSON.stringify({
          from: this.config.from,
          to: [to],
          subject,
          text,
          reply_to: this.config.replyTo,
        }),
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      });
    } catch {
      // The original error can hold request details, which must not reach logs.
      throw new EmailNotSentError(null);
    }
    if (!response.ok) throw new EmailNotSentError(response.status);
  }
}
