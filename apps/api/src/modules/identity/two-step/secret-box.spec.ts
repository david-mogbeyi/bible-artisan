import { randomBytes } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { SecretBox } from './secret-box';

describe('SecretBox', () => {
  const box = new SecretBox(randomBytes(32));
  const secret = randomBytes(20);

  it('opens what it sealed, never sealing it the same way twice', () => {
    const [one, two] = [box.seal(secret, 'alice'), box.seal(secret, 'alice')];
    expect(one).not.toBe(two);
    expect([box.open(one, 'alice'), box.open(two, 'alice')]).toStrictEqual([secret, secret]);
  });

  it('refuses another owner, another key and a changed secret', () => {
    const sealed = box.seal(secret, 'alice');
    const [version, iv, tag] = sealed.split('.');
    expect(() => box.open(sealed, 'bob')).toThrow();
    expect(() => new SecretBox(randomBytes(32)).open(sealed, 'alice')).toThrow();
    expect(() => box.open([version, iv, tag, 'AAAA'].join('.'), 'alice')).toThrow();
    expect(() => box.open('v2.a.b.c', 'alice')).toThrow('Unknown sealed format');
  });
});
