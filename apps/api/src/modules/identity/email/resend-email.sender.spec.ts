import { describe, expect, it, vi } from 'vitest';
import { EmailNotSentError } from './email-sender';
import { ResendEmailSender } from './resend-email.sender';

const CONFIG = {
  apiKey: 'key-1',
  from: 'App <app@example.test>',
  replyTo: 'help@example.test',
};
const MESSAGE = { to: 'reader@example.test', subject: 'Subject', text: 'Text' };

describe('ResendEmailSender', () => {
  it('posts one plain-text email with its idempotency key', async () => {
    const fetchFn = vi.fn<typeof fetch>(() => Promise.resolve(new Response('{"id":"x"}')));
    await new ResendEmailSender(CONFIG, fetchFn).send(MESSAGE, 'row-1');
    const [url, init] = fetchFn.mock.calls[0] ?? [];
    expect(url).toBe('https://api.resend.com/emails');
    expect(init?.headers).toStrictEqual({
      authorization: 'Bearer key-1',
      'content-type': 'application/json',
      'idempotency-key': 'row-1',
    });
    expect(JSON.parse(init?.body as string)).toStrictEqual({
      from: CONFIG.from,
      to: [MESSAGE.to],
      subject: 'Subject',
      text: 'Text',
      reply_to: CONFIG.replyTo,
    });
  });

  it('fails with the status alone when it is refused or the request fails', async () => {
    const refused = new ResendEmailSender(CONFIG, () =>
      Promise.resolve(new Response(`bad address ${MESSAGE.to}`, { status: 422 })),
    );
    const offline = new ResendEmailSender(CONFIG, () => Promise.reject(new Error(MESSAGE.to)));
    for (const [sender, status] of [
      [refused, 422],
      [offline, null],
    ] as const) {
      const error: unknown = await sender.send(MESSAGE, 'row-1').catch((e: unknown) => e);
      expect(error).toBeInstanceOf(EmailNotSentError);
      expect(error).toMatchObject({ status });
      expect(String(error)).not.toContain(MESSAGE.to);
    }
  });
});
