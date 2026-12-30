import type { BibleEditionAttribution } from '@bible-artisan/contracts';

/** Translation attribution, shown beside every display of Scripture (PRD section 20). */
export function Attribution({
  edition,
}: {
  edition: Pick<BibleEditionAttribution, 'attribution' | 'noticeUrl'>;
}) {
  return (
    <p className="text-sm text-muted">
      {edition.attribution}
      {edition.noticeUrl ? (
        <>
          {' '}
          <a href={edition.noticeUrl} target="_blank" rel="noopener noreferrer" className="link">
            About this translation <span className="sr-only">(opens in a new tab)</span>
          </a>
        </>
      ) : null}
    </p>
  );
}
