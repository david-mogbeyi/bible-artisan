import {
  type NoteBlock,
  type NoteDocument,
  type NoteInline,
  type PublicationChoices,
  type PublishedNode,
  type PublishedStudy,
  publishedStudySchema,
} from '@bible-artisan/contracts';
import type { PublicationSources } from '../../database/models/study-publication.model';
import type { MaterialEdge, MaterialNode, PublicationMaterial } from './publication-material';
import { labelOf, nodesFromAi, type SettledStep, settledSteps } from './publication-settings';

export interface BuiltPublication {
  study: PublishedStudy;
  /** Which stored rows the copy's own ids stand for. Private. */
  sources: PublicationSources;
}

/** What a mention of a node that isn't shared reads as. */
export const UNSHARED_MENTION = 'another node';

/** The copy's own ids, given out in order: `n1`, `n2`, … They count shared things only. */
class LocalIds {
  readonly sources: string[] = [];
  private readonly ids = new Map<string, string>();
  constructor(private readonly prefix: string) {}

  add(id: string): string {
    const known = this.ids.get(id);
    if (known) return known;
    this.sources.push(id);
    const local = `${this.prefix}${this.sources.length}`;
    this.ids.set(id, local);
    return local;
  }

  of(id: string): string {
    const local = this.ids.get(id);
    if (!local) throw new Error('PublicationBuilder: an id that is not shared');
    return local;
  }
}

/**
 * A note's words and formatting. A mention carries a stored id and the label from when it was
 * written, so it becomes the node's name as published, or "another node"; a passage link becomes
 * its label.
 */
function publicNote(doc: NoteDocument, labels: ReadonlyMap<string, string>): NoteDocument {
  const inline = (node: NoteInline): NoteInline => {
    if (node.type === 'nodeMention') {
      return { type: 'text', text: labels.get(node.attrs.nodeId) || UNSHARED_MENTION };
    }
    if (node.type === 'scriptureReference') return { type: 'text', text: node.attrs.label };
    return node;
  };
  const block = <B extends NoteBlock>(node: B): B => {
    switch (node.type) {
      case 'paragraph':
      case 'heading':
        return node.content ? { ...node, content: node.content.map(inline) } : node;
      case 'blockquote':
        return { ...node, content: node.content.map(block) };
      case 'bulletList':
      case 'orderedList':
        return {
          ...node,
          content: node.content.map((item) => ({ ...item, content: item.content.map(block) })),
        };
    }
    return node;
  };
  return { type: 'doc', content: doc.content.map(block) };
}

/** What a node of each type shares, besides what every node does. */
function content(node: MaterialNode, material: PublicationMaterial) {
  switch (node.type) {
    case 'scripture': {
      const passage = node.referenceId ? material.passages.get(node.referenceId) : undefined;
      return {
        type: node.type,
        label: labelOf(node, material),
        edition: {
          abbreviation: passage?.edition.abbreviation ?? '',
          name: passage?.edition.name ?? '',
          attribution: passage?.edition.attribution ?? '',
          noticeUrl: passage?.edition.noticeUrl ?? null,
        },
        verses: passage?.text ?? null,
      };
    }
    case 'conclusion':
      return { type: node.type };
    case 'source': {
      if (!node.source) throw new Error('PublicationBuilder: a source without a citation');
      return { type: node.type, source: node.source };
    }
    default:
      return { type: node.type, text: node.text ?? '' };
  }
}

/**
 * Where each link first appears among `steps`: the first at which both of its nodes are shown
 * and, given `recordedAt`, not before the step it was recorded under. One recorded after the
 * last of them appears on the last.
 */
function linksByStep(
  steps: readonly SettledStep[],
  edges: readonly MaterialEdge[],
  order: ReadonlyMap<string, number>,
  recordedAt: ReadonlyMap<string, number> | null,
): MaterialEdge[][] {
  const shownAt = new Map<string, number>();
  steps.forEach((step, index) => {
    if (!shownAt.has(step.node.id)) shownAt.set(step.node.id, index);
  });
  const result: MaterialEdge[][] = steps.map(() => []);
  for (const edge of edges) {
    const from = shownAt.get(edge.sourceNodeId);
    const to = shownAt.get(edge.targetNodeId);
    if (from === undefined || to === undefined) continue;
    let at = Math.max(from, to);
    const recorded = recordedAt?.get(edge.id) ?? 0;
    while (at < steps.length - 1 && (order.get(steps[at]?.id ?? '') ?? 0) < recorded) at += 1;
    result[at]?.push(edge);
  }
  return result;
}

const orNull = (text: string): string | null => (text === '' ? null : text);

/**
 * The published copy of a study: what preview shows, what publishing stores and what a reader
 * receives. A pure function of the study's rows and the author's choices. Only shared steps, the
 * nodes they are about, links with both ends among those, and the notes the author added go in,
 * and the result is checked against `publishedStudySchema`, which names every field there is.
 */
export function buildPublication(
  material: PublicationMaterial,
  choices: PublicationChoices,
  publishedBefore: boolean,
): BuiltPublication {
  const all = settledSteps(material, choices, publishedBefore);
  const order = new Map(all.map((step, index) => [step.id, index]));
  const journey = all.filter((step) => step.setting === 'lesson' || step.setting === 'journey');
  const byId = new Map(journey.map((step) => [step.id, step]));
  const lesson = choices.lesson.flatMap(({ stepId, why }) => {
    const step = byId.get(stepId);
    return step?.setting === 'lesson' ? [{ step, why }] : [];
  });

  const stepIds = new LocalIds('s');
  const nodeIds = new LocalIds('n');
  const linkIds = new LocalIds('l');
  const nodes = new Map<string, MaterialNode>();
  /** What each shared node is called in public: a conclusion by what it last said there. */
  const labels = new Map<string, string>();
  for (const step of journey) {
    stepIds.add(step.id);
    nodeIds.add(step.node.id);
    nodes.set(step.node.id, step.node);
    labels.set(step.node.id, labelOf(step.node, material, step.conclusion));
  }

  const recordedAt = new Map(
    all.flatMap((step, index) => step.recordedEdgeIds.map((id) => [id, index] as const)),
  );
  const journeyLinks = linksByStep(journey, material.edges, order, recordedAt);
  const lessonLinks = linksByStep(
    lesson.map(({ step }) => step),
    material.edges,
    order,
    null,
  );
  const links = journeyLinks.flat();
  for (const edge of links) linkIds.add(edge.id);

  const fromAi = nodesFromAi(material);
  const included = new Set(choices.includedNoteIds);
  const study: PublishedStudy = {
    schemaVersion: 1,
    title: choices.title,
    authorName: orNull(choices.authorName),
    introduction: lesson.length > 0 ? orNull(choices.introduction) : null,
    closingWords: lesson.length > 0 ? orNull(choices.closingWords) : null,
    nodes: [...nodes.values()].map((node): PublishedNode => {
      const at = material.positions.get(node.id);
      return {
        id: nodeIds.of(node.id),
        fromAi: fromAi.has(node.id),
        picture: material.pictures.get(node.id) ?? null,
        position: at ? { x: at.x, y: at.y } : null,
        notes: material.notes
          .filter((note) => note.nodeId === node.id && included.has(note.id))
          .map((note) => publicNote(note.content, labels)),
        ...content(node, material),
      };
    }),
    links: links.map((edge) => ({
      id: linkIds.of(edge.id),
      from: nodeIds.of(edge.sourceNodeId),
      to: nodeIds.of(edge.targetNodeId),
      type: edge.type,
      note: edge.note,
      fromAi: edge.fromAi,
    })),
    steps: journey.map((step) => ({
      id: stepIds.of(step.id),
      nodeId: nodeIds.of(step.node.id),
      change: step.change,
      conclusion: step.conclusion,
    })),
    journey: journey.map((step, index) => ({
      stepId: stepIds.of(step.id),
      linkIds: (journeyLinks[index] ?? []).map((edge) => linkIds.of(edge.id)),
    })),
    lesson: lesson.map(({ step, why }, index) => ({
      stepId: stepIds.of(step.id),
      linkIds: (lessonLinks[index] ?? []).map((edge) => linkIds.of(edge.id)),
      why: orNull(why),
    })),
  };
  return {
    study: publishedStudySchema.parse(study),
    sources: { nodes: nodeIds.sources, links: linkIds.sources, steps: stepIds.sources },
  };
}
