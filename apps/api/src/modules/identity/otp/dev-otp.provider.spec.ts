import { afterEach, describe, expect, it, vi } from 'vitest';
import { DevOtpProvider } from './dev-otp.provider';

afterEach(() => {
  vi.useRealTimers();
});

describe('DevOtpProvider', () => {
  it('refuses to run in production', () => {
    expect(() => new DevOtpProvider('production')).toThrow(/cannot run in production/);
  });

  it.each(['development', 'test'])(
    'takes 0000 once, and no other code, in %s, with a stable subject per email',
    async (nodeEnv) => {
      const provider = new DevOtpProvider(nodeEnv);
      expect(provider.latestCodeFor('a@example.test')).toBeUndefined();
      const { providerRef } = await provider.send('a@example.test');
      expect(provider.latestCodeFor('a@example.test')).toBe('0000');
      await expect(provider.verify(providerRef, '1111')).resolves.toStrictEqual({
        status: 'invalid',
      });
      await expect(provider.verify(providerRef, '0000')).resolves.toStrictEqual({
        status: 'ok',
        subject: expect.stringMatching(/^dev\|[0-9a-f]{32}$/),
      });
      await expect(provider.verify(providerRef, '0000')).resolves.toStrictEqual({
        status: 'expired',
      });
    },
  );

  it('takes no code that was never sent, and expires one after 10 minutes', async () => {
    vi.useFakeTimers();
    const provider = new DevOtpProvider('test');
    await expect(provider.verify('dev-email-unknown', '0000')).resolves.toStrictEqual({
      status: 'expired',
    });
    const { providerRef } = await provider.send('b@example.test');
    vi.advanceTimersByTime(10 * 60_000);
    await expect(provider.verify(providerRef, '0000')).resolves.toStrictEqual({
      status: 'expired',
    });
  });
});
