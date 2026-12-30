import {
  EDGE_PHRASES,
  nodePreview,
  type PublicationChange,
  type PublishedLink,
  type PublishedNode,
  type PublishedStudy,
} from '@bible-artisan/contracts';
import { canonicalJson } from '../../common/mutation/fingerprint';
import type { BuiltPublication } from './publication-builder';

const same = (a: unknown, b: unknown): boolean => canonicalJson(a) === canonicalJson(b);

/** A copy's things by the stored row each stands for: its own ids are numbered afresh each time. */
function bySource<T>(things: readonly T[], sources: readonly string[]): Map<string, T> {
  return new Map(
    things.flatMap((thing, index) => {
      const source = sources[index];
      return source === undefined ? [] : [[source, thing] as const];
    }),
  );
}

/** What each node is called in a copy: a conclusion by what it last said there. */
function labels(study: PublishedStudy): Map<string, string> {
  const said = new Map(study.steps.map((step) => [step.nodeId, step.conclusion?.text ?? '']));
  return new Map(
    study.nodes.map((node) => {
      if (node.type === 'scripture') return [node.id, node.label];
      if (node.type === 'source') return [node.id, nodePreview(node.source.title)];
      return [
        node.id,
        nodePreview(node.type === 'conclusion' ? (said.get(node.id) ?? '') : node.text),
      ];
    }),
  );
}

/** A node's own content: not its number, place, picture or notes. */
function wordsOf(node: PublishedNode): unknown {
  return { ...node, id: null, position: null, picture: null, notes: null };
}

/**
 * What publishing `after` would change for readers of `before`, for the author to look at first:
 * changed wording and new links in particular, which go out with an update unasked.
 */
export function publicationChanges(
  before: BuiltPublication,
  after: BuiltPublication,
): PublicationChange[] {
  const changes: PublicationChange[] = [];
  const add = (kind: PublicationChange['kind'], text = '') => changes.push({ kind, text });
  const [was, now] = [before.study, after.study];
  const [oldNames, names] = [labels(was), labels(now)];

  const oldNodes = bySource(was.nodes, before.sources.nodes);
  const nodes = bySource(now.nodes, after.sources.nodes);
  let moved = false;
  for (const [source, node] of nodes) {
    const old = oldNodes.get(source);
    if (!old) continue;
    const name = names.get(node.id) ?? '';
    if (!same(wordsOf(old), wordsOf(node))) add('wording', name);
    if (!same(old.notes, node.notes)) add('note', name);
    if (!same([old.position, old.picture], [node.position, node.picture])) moved = true;
  }

  const oldLinks = bySource(was.links, before.sources.links);
  const links = bySource(now.links, after.sources.links);
  const sentence = (link: PublishedLink, by: ReadonlyMap<string, string>) =>
    `“${by.get(link.from) ?? ''}” ${EDGE_PHRASES[link.type].outgoing} “${by.get(link.to) ?? ''}”`;
  const said = ({ type, note, fromAi }: PublishedLink) => ({ type, note, fromAi });
  for (const [source, link] of links) {
    const old = oldLinks.get(source);
    if (!old) add('link_added', sentence(link, names));
    else if (!same(said(old), said(link))) add('link_changed', sentence(link, names));
  }
  for (const [source, link] of oldLinks) {
    if (!links.has(source)) add('link_removed', sentence(link, oldNames));
  }

  const oldSteps = bySource(was.steps, before.sources.steps);
  const steps = bySource(now.steps, after.sources.steps);
  const stepName = (
    step: PublishedStudy['steps'][number],
    by: ReadonlyMap<string, string>,
  ): string => (step.conclusion ? nodePreview(step.conclusion.text) : (by.get(step.nodeId) ?? ''));
  for (const [source, step] of steps) {
    const old = oldSteps.get(source);
    if (!old) add('step_added', stepName(step, names));
    else if (!same([old.change, old.conclusion], [step.change, step.conclusion])) {
      add('wording', stepName(step, names));
    }
  }
  for (const [source, step] of oldSteps) {
    if (!steps.has(source)) add('step_removed', stepName(step, oldNames));
  }

  const taught = ({ study, sources }: BuiltPublication) => {
    const sourceOf = new Map(study.steps.map((step, index) => [step.id, sources.steps[index]]));
    return study.lesson.map(({ stepId, why }) => [sourceOf.get(stepId), why]);
  };
  if (!same(taught(before), taught(after))) add('lesson');
  const details = ({ title, authorName, introduction, closingWords }: PublishedStudy) => [
    title,
    authorName,
    introduction,
    closingWords,
  ];
  if (!same(details(was), details(now))) add('details');
  if (moved) add('scene');
  return changes;
}
