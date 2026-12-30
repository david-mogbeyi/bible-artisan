import {
  nodePreview,
  pathSteps,
  type PublicationChoices,
  SCRIPTURE_LABEL_UNAVAILABLE,
  type StepChange,
  type StepConclusion,
  type StepSetting,
} from '@bible-artisan/contracts';
import type { MaterialNode, MaterialVersion, PublicationMaterial } from './publication-material';

/** One step of the study with what the author chose for it. */
export interface SettledStep {
  id: string;
  node: MaterialNode;
  change: StepChange | null;
  /** What a conclusion said at this step; null for every other type. */
  conclusion: StepConclusion | null;
  /** The links recorded while on this step, by link id. */
  recordedEdgeIds: string[];
  /** Null: added since the first publish, and left out until the author chooses. */
  setting: StepSetting | null;
}

/** The choices a study starts from. Nothing of it is public until it is published. */
export function defaultChoices(studyTitle: string): PublicationChoices {
  return {
    title: studyTitle,
    authorName: '',
    introduction: '',
    closingWords: '',
    privateNodeIds: [],
    journeyStepIds: [],
    lesson: [],
    setAside: [],
    includedNoteIds: [],
  };
}

export function labelOf(
  node: MaterialNode,
  material: PublicationMaterial,
  conclusion: StepConclusion | null = null,
): string {
  if (node.type === 'scripture') {
    const passage = node.referenceId ? material.passages.get(node.referenceId) : undefined;
    return passage?.label ?? SCRIPTURE_LABEL_UNAVAILABLE;
  }
  return nodePreview(conclusion?.text ?? node.source?.title ?? node.text ?? '');
}

/**
 * The nodes made from one another, by "Change to…" or duplication, deleted ones included: each
 * node's family by its first member's id. A node outside every family is its own.
 */
function families(material: PublicationMaterial): (nodeId: string) => string {
  const parent = new Map<string, string>();
  const rootOf = (id: string): string => {
    let root = id;
    for (let next = parent.get(root); next !== undefined; next = parent.get(root)) root = next;
    return root;
  };
  for (const { nodeId, changedFromNodeId, duplicateOfNodeId } of material.events) {
    for (const from of [changedFromNodeId, duplicateOfNodeId]) {
      if (!nodeId || !from) continue;
      const [a, b] = [rootOf(nodeId), rootOf(from)];
      if (a !== b) parent.set(a, b);
    }
  }
  return rootOf;
}

/** The nodes AI added, here or before the study was duplicated, and those made from one. */
export function nodesFromAi(
  material: Pick<PublicationMaterial, 'nodes' | 'events' | 'copiedFromAi'>,
): ReadonlySet<string> {
  const added = new Set([
    ...material.copiedFromAi,
    ...material.nodes.filter((node) => node.origin === 'ai').map((node) => node.id),
    ...material.events
      .filter(
        (event) =>
          event.type === 'ai_suggestion_accepted' &&
          event.outcome === 'created' &&
          // An accepted link names one of the nodes it joins, which it did not add.
          event.edgeId === null,
      )
      .flatMap((event) => event.nodeId ?? []),
  ]);
  // Oldest first, so a chain of changes passes the mark along in one pass.
  for (const { type, nodeId, changedFromNodeId, duplicateOfNodeId } of material.events) {
    // A passage's "duplicate" is only another node of the same verses, which the author may have added.
    const copiedFrom = type === 'scripture_added_to_graph' ? null : duplicateOfNodeId;
    if (nodeId && [changedFromNodeId, copiedFrom].some((id) => id && added.has(id))) {
      added.add(nodeId);
    }
  }
  return added;
}

const wording = (version: MaterialVersion): StepConclusion => ({
  text: version.statement,
  status: version.status,
  established: version.established,
  reason: version.reason,
});

/**
 * The study's steps in order, each with its setting:
 *
 * - `private` when its node is Private. A node with no setting of its own is Private if any node
 *   of its family is, so changing a node's type, undoing that, or duplicating it never shares what
 *   the author kept back. Choosing Lesson or Journey only for one of its steps is its own setting.
 * - `lesson` or `journey` as chosen;
 * - otherwise `journey` before the study was first published, and null (left out) after it.
 */
export function settledSteps(
  material: PublicationMaterial,
  choices: PublicationChoices,
  publishedBefore: boolean,
): SettledStep[] {
  const steps = pathSteps(
    material.nodes,
    // The recorded words name other nodes, private ones too, so they are never read here.
    material.events.map((event) => ({ ...event, text: '' })),
  );
  const lesson = new Set(choices.lesson.map((step) => step.stepId));
  const journey = new Set(choices.journeyStepIds);
  const chosen = new Set(
    steps.filter((step) => lesson.has(step.id) || journey.has(step.id)).map((step) => step.nodeId),
  );
  const familyOf = families(material);
  const privateNodes = new Set(choices.privateNodeIds);
  const privateFamilies = new Set(choices.privateNodeIds.map(familyOf));
  const isPrivate = (nodeId: string) =>
    privateNodes.has(nodeId) || (!chosen.has(nodeId) && privateFamilies.has(familyOf(nodeId)));

  const eventById = new Map(material.events.map((event) => [event.id, event]));
  const versionsOf = new Map<string, MaterialVersion[]>();
  for (const version of material.versions) {
    const list = versionsOf.get(version.nodeId);
    if (list) list.push(version);
    else versionsOf.set(version.nodeId, [version]);
  }
  /** The version each conclusion step recorded, or null when nothing did. */
  const recorded = steps.map(({ nodeId, eventIds }) => {
    const ids = eventIds.map((id) => eventById.get(id)?.versionId);
    const versions = (versionsOf.get(nodeId) ?? []).filter((version) => ids.includes(version.id));
    return versions.at(-1) ?? null;
  });
  const conclusionAt = (index: number): StepConclusion | null => {
    const step = steps[index];
    if (step?.node.type !== 'conclusion') return null;
    const own = recorded[index];
    if (own) return wording(own);
    // Nothing recorded its wording (a duplicated study): what it said before its next change.
    const next = recorded.find((version, at) => at > index && version?.nodeId === step.nodeId);
    const before = (versionsOf.get(step.nodeId) ?? []).filter(
      (version) => !next || version.versionNumber < next.versionNumber,
    );
    const version = before.at(-1);
    return version ? wording(version) : null;
  };

  return steps.map((step, index) => ({
    id: step.id,
    node: step.node,
    change: step.change,
    conclusion: conclusionAt(index),
    recordedEdgeIds: step.links.flatMap((link) => eventById.get(link.id)?.edgeId ?? []),
    setting: isPrivate(step.nodeId)
      ? 'private'
      : lesson.has(step.id)
        ? 'lesson'
        : journey.has(step.id) || !publishedBefore
          ? 'journey'
          : null,
  }));
}
