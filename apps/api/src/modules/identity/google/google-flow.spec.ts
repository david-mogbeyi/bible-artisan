import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { GOOGLE_FLOW_TTL_SECONDS, GoogleFlowCookie, pageOf } from './google-flow';

describe('GoogleFlowCookie', () => {
  const cookie = new GoogleFlowCookie('secret-1');

  it('gives a flow back only to the state it was started with, for ten minutes', () => {
    const now = Date.now();
    const { flow, value } = cookie.start('/studies', randomUUID(), now);
    const header = `other=1; ba_google=${value}; ba_session=x`;
    expect(cookie.read(header, flow.state, now)).toStrictEqual(flow);
    const later = now + GOOGLE_FLOW_TTL_SECONDS * 1000;
    const another = cookie.start('/', null, now);
    expect([
      cookie.read(header, another.flow.state, now),
      cookie.read(header, undefined, now),
      cookie.read(header, flow.state, later),
      cookie.read(undefined, flow.state, now),
      cookie.read(`ba_google=${value.slice(0, -4)}AAAA`, flow.state, now),
      new GoogleFlowCookie('secret-2').read(header, flow.state, now),
    ]).toStrictEqual([null, null, null, null, null, null]);
  });
});

describe('pageOf', () => {
  it.each([
    ['/studies/42?tab=thread', '/studies/42?tab=thread'],
    ['//evil.example/', '/'],
    ['/\\evil.example', '/'],
    ['/\t/evil.example', '/'],
    ['https://evil.example/', '/'],
    [`/${'a'.repeat(1000)}`, '/'],
    [undefined, '/'],
    [['/a', '/b'], '/'],
  ])('%j opens %s', (next, page) => {
    expect(pageOf('https://app.example.test', next)).toBe(page);
  });
});
