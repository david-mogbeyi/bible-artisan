import { describe, expect, it } from 'vitest';
import { updatePreferencesRequestSchema } from './preferences';

const CHOICES = {
  expectedRevision: 1,
  displayName: 'Ada',
  timezone: 'Africa/Lagos',
  readingSize: 'large',
  defaultEditionId: null,
  signInEmails: true,
  reminderEmails: false,
};

describe('updatePreferencesRequestSchema', () => {
  it('trims the name', () => {
    const name = (displayName: string | null) =>
      updatePreferencesRequestSchema.parse({ ...CHOICES, displayName }).displayName;
    expect([name('  Ada '), name('   '), name(null)]).toStrictEqual(['Ada', '', null]);
  });

  it.each([
    [{ displayName: 'x'.repeat(81) }],
    [{ displayName: 'two\nlines' }],
    [{ timezone: 'Mars/Olympus' }],
    [{ timezone: '+01:00' }],
    [{ readingSize: 'huge' }],
    [{ defaultEditionId: 'web' }],
  ])('refuses %j', (change) => {
    expect(updatePreferencesRequestSchema.safeParse({ ...CHOICES, ...change }).success).toBe(false);
  });
});
