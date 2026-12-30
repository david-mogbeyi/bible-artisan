import {
  EXCERPT_KIND_NAMES,
  NODE_STATUS_NAMES,
  NODE_TYPE_NAMES,
  type PublishedNode,
  SOURCE_KIND_NAMES,
} from '@bible-artisan/contracts';
import { Attribution } from '@/components/bible/attribution';
import { SourceUrl } from '@/components/nodes/source-url';
import { NoteContent } from '@/components/notes/note-content';
import { Change } from '@/components/studies/change';
import { FROM_AI, type PlayerStep, stepTitle } from '@/lib/published-view';

export const STEP_COPY = {
  noVerses: "This translation's words can't be shared here.",
  note: "Author's note",
  established: 'Established by the author',
  whyChanged: 'Why it changed',
  whatChanged: 'What changed',
  why: 'Why this matters',
} as const;

/** A step in full, in words: everything the scene shows of it, and more. */
export function PlayerStepContent({ step, position }: { step: PlayerStep; position: string }) {
  const { node, conclusion } = step;
  // Longer than a heading: the words are below in full, and the heading stays for a screen reader.
  const long = step.text.trim() !== step.label;
  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-2 text-[13px] text-muted">
        <span>{position}</span>
        <span className="flex flex-wrap gap-1.5">
          {node.fromAi ? <span className="tag">{FROM_AI}</span> : null}
          <span className="tag" style={{ background: `var(--color-node-${node.type}-soft)` }}>
            {stepTitle(step)}
          </span>
        </span>
      </div>
      <div className="flex flex-col gap-1.5">
        <h2 className={long ? 'sr-only' : 'text-xl break-words'}>{step.label}</h2>
        {conclusion ? (
          <p className="text-[13px] text-muted">
            {[
              NODE_STATUS_NAMES[conclusion.status],
              conclusion.established ? STEP_COPY.established : null,
            ]
              .filter(Boolean)
              .join(' · ')}
          </p>
        ) : null}
      </div>
      {long ? <p className="note-card break-words whitespace-pre-wrap">{step.text}</p> : null}
      {node.type === 'scripture' ? <Verses node={node} /> : null}
      {node.type === 'source' ? <SourceDetails source={node.source} /> : null}
      {conclusion?.reason ? (
        <div>
          <h3 className="text-[13px] !font-bold !tracking-normal text-muted">
            {STEP_COPY.whyChanged}
          </h3>
          <p className="break-words whitespace-pre-wrap">{conclusion.reason}</p>
        </div>
      ) : null}
      {step.why ? (
        <div className="well">
          <h3 className="mb-1 text-[13px] !font-bold !tracking-normal">{STEP_COPY.why}</h3>
          <p className="break-words whitespace-pre-wrap">{step.why}</p>
        </div>
      ) : null}
      {node.notes.map((note, index) => (
        <div key={index} className="note-card">
          <h3 className="mb-1 text-[13px] !font-bold !tracking-normal">{STEP_COPY.note}</h3>
          <NoteContent doc={note} label={STEP_COPY.note} />
        </div>
      ))}
      <div className="text-[13px]">
        <h3 className="!font-bold !tracking-normal text-muted">{STEP_COPY.whatChanged}</h3>
        <ul className="mt-1 flex flex-col gap-1.5">
          <Change sign={step.change ? '~' : '+'}>
            {step.change ? stepTitle(step) : `${NODE_TYPE_NAMES[node.type]} added`}
          </Change>
          {step.links.map((link) => (
            <Change key={link.id} sign={link.opposes ? '~' : '+'}>
              {link.sentence}
              {link.fromAi ? <span className="text-muted"> ({FROM_AI})</span> : null}
              {link.note ? (
                <span className="block break-words whitespace-pre-wrap text-muted">
                  {link.note}
                </span>
              ) : null}
            </Change>
          ))}
        </ul>
      </div>
    </>
  );
}

/** The passage, verbatim, with its translation. */
function Verses({ node }: { node: Extract<PublishedNode, { type: 'scripture' }> }) {
  const { verses, edition } = node;
  const chapters = new Set((verses ?? []).map(({ chapter }) => chapter)).size;
  return (
    <figure className="m-0 flex flex-col gap-1.5">
      {verses ? (
        <blockquote className="verse-card m-0">
          {verses.map(({ chapter, verse, text }, index) => (
            <span key={`${chapter}:${verse}`}>
              {verses.length > 1 ? (
                <sup className="mr-1 font-sans text-[11px] text-muted">
                  <span className="sr-only">Verse </span>
                  {chapters > 1 && verses[index - 1]?.chapter !== chapter
                    ? `${chapter}:${verse}`
                    : verse}
                </sup>
              ) : null}
              {text}{' '}
            </span>
          ))}
        </blockquote>
      ) : (
        <p>{STEP_COPY.noVerses}</p>
      )}
      <figcaption className="flex flex-col gap-0.5 text-[13px]">
        {edition.attribution.includes(edition.name) ? null : (
          <span className="font-semibold">{edition.name}</span>
        )}
        <Attribution edition={edition} />
      </figcaption>
    </figure>
  );
}

function SourceDetails({
  source,
}: {
  source: Extract<PublishedNode, { type: 'source' }>['source'];
}) {
  const facts = [
    SOURCE_KIND_NAMES[source.kind],
    source.author,
    source.workTitle,
    source.publicationDetails,
    source.locator,
  ].filter(Boolean);
  return (
    <>
      <p className="text-[13px] break-words text-muted">{facts.join(' · ')}</p>
      {source.url ? (
        <p className="text-[13px] break-all">
          <SourceUrl url={source.url} />
        </p>
      ) : null}
      {source.excerpt ? (
        <figure className="m-0 flex flex-col gap-1">
          <blockquote className="note-card m-0 break-words whitespace-pre-wrap">
            {source.excerpt}
          </blockquote>
          {source.excerptKind ? (
            <figcaption className="text-[13px] text-muted">
              {EXCERPT_KIND_NAMES[source.excerptKind]}
            </figcaption>
          ) : null}
        </figure>
      ) : null}
    </>
  );
}
