import { describe, expect, it } from 'vitest';
import { displayText } from './thread-display';

const conclusion = { label: 'Conscience is a witness', deleted: false };
const updated = (payload: Record<string, unknown>) =>
  displayText({
    type: 'conclusion_updated',
    payload,
    target: conclusion,
    origin: null,
    branch: null,
  });

describe('displayText: conclusion_updated', () => {
  it('calls a new statement a revision, and a status-only change by the status it set', () => {
    expect(updated({ status: 'revised', statementChanged: true })).toBe(
      'Revised the conclusion “Conscience is a witness”',
    );
    expect(
      updated({ status: 'supported', previousStatus: 'revised', statementChanged: false }),
    ).toBe('Marked the conclusion “Conscience is a witness” Supported');
    expect(
      updated({
        status: 'tentative',
        previousStatus: 'supported',
        established: false,
        previousEstablished: true,
        statementChanged: false,
      }),
    ).toBe(
      'Marked the conclusion “Conscience is a witness” Tentative (“Established by me” cleared)',
    );
    // An event recorded without `statementChanged` keeps the old wording.
    expect(updated({ status: 'supported' })).toBe(
      'Revised the conclusion “Conscience is a witness”',
    );
  });
});

describe('displayText: a node changed into another type', () => {
  const made = (type: string, payload: Record<string, unknown>) =>
    displayText({ type, payload, target: conclusion, origin: null, branch: null });

  it('says what the new node was, and whether the original was kept', () => {
    expect(made('conclusion_created', { convertedFromType: 'thought', originalKept: false })).toBe(
      'Changed a thought into the conclusion “Conscience is a witness”',
    );
    expect(
      made('scripture_added_to_graph', {
        convertedFromType: 'observation',
        originalKept: true,
        referenceLabel: 'Romans 9:1',
      }),
    ).toBe('Made Romans 9:1 from an observation');
    expect(made('conclusion_created', {})).toBe('Drafted the conclusion “Conscience is a witness”');
  });
});

describe('displayText: publishing', () => {
  const said = (type: string, payload: Record<string, unknown> = {}) =>
    displayText({ type, payload, target: null, origin: null, branch: null });

  it('tells the first publish from an update, and says when a study was unpublished', () => {
    expect([
      said('study_published', { update: false }),
      said('study_published', { update: true }),
      said('study_unpublished'),
    ]).toEqual(['Published this study', 'Updated the published study', 'Unpublished this study']);
  });
});
