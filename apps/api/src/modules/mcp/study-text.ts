import { type DraftListResponse, nodeLabel, type StudyExport } from '@bible-artisan/contracts';

/**
 * A study as Claude reads it: what is in it now, with the ids its links and drafts are made of.
 * Deleted nodes, links, notes and highlights are left out; `renderStudyMarkdown` has the history.
 */
export function studyForClaude(data: StudyExport, drafts: DraftListResponse['items']) {
  const labels = new Map(data.scripture.map((passage) => [passage.referenceId, passage]));
  const label = (id: string | null) => (id === null ? undefined : labels.get(id)?.label);
  return {
    id: data.study.id,
    title: data.study.title,
    description: data.study.description ?? undefined,
    state: data.study.lifecycle,
    tags: data.study.tags.length > 0 ? data.study.tags : undefined,
    startingPassage: label(data.study.startingReferenceId),
    mainQuestionId: data.study.mainQuestionNodeId ?? undefined,
    nodes: data.nodes.filter(isLive).map((node) => ({
      id: node.id,
      type: node.type,
      text:
        node.type === 'scripture'
          ? nodeLabel(node, labels)
          : [node.title, node.body].filter((part) => part !== null).join('\n'),
      status: node.questionStatus ?? node.conclusionStatus ?? undefined,
      establishedByUser: node.establishedAt ? true : undefined,
      source: node.source ?? undefined,
    })),
    links: data.edges.filter(isLive).map((edge) => ({
      from: edge.sourceNodeId,
      to: edge.targetNodeId,
      type: edge.type,
      note: edge.note ?? undefined,
    })),
    notes: data.notes.filter(isLive).map((note) => ({
      onNode: note.targetNodeId ?? undefined,
      onPassage: label(note.targetReferenceId),
      text: note.plainText,
    })),
    highlights: data.highlights.filter(isLive).map((highlight) => ({
      passage: label(highlight.referenceId),
      label: highlight.label ?? undefined,
    })),
    openDrafts: drafts.map((draft) =>
      draft.kind === 'node'
        ? { id: draft.id, type: draft.type, text: draft.label, reason: draft.reason }
        : {
            id: draft.id,
            type: draft.type,
            from: draft.source.id,
            to: draft.target.id,
            reason: draft.reason,
          },
    ),
  };
}

function isLive(row: { deletedAt: string | null }): boolean {
  return row.deletedAt === null;
}
