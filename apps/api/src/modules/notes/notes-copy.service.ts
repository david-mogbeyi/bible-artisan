import { Injectable } from '@nestjs/common';
import type { NoteDocument } from '@bible-artisan/contracts';
import type { StudyMutation } from '../../common/mutation/study-mutation';
import { Annotation } from '../../database/models/annotation.model';
import { NoteVersion } from '../../database/models/note-version.model';
import { Note } from '../../database/models/note.model';

/**
 * Copies a study's live notes and highlights into the study a mutation is creating. The caller
 * has resolved the source as the owner's, holds its row lock, and has copied its nodes.
 */
@Injectable()
export class NotesCopyService {
  /**
   * Each note as it reads now, as version 1. A note keeps its place on a copied node; one whose
   * node was deleted becomes a note on the study. Returns the original note ids, each with its
   * copy's.
   */
  async copyNotes(
    m: StudyMutation,
    sourceStudyId: string,
    nodeIds: ReadonlyMap<string, string>,
  ): Promise<Map<string, string>> {
    const notes = await Note.findAll({
      where: { studyId: sourceStudyId, ownerId: m.ownerId, deletedAt: null },
    });
    const ids = new Map(notes.map((note) => [note.id, crypto.randomUUID() as string]));
    const copies = notes.map((note) => ({
      id: ids.get(note.id),
      targetNodeId: nodeIds.get(note.targetNodeId ?? '') ?? null,
      targetReferenceId: note.targetReferenceId,
      targetAnchorJson: note.targetAnchorJson,
      richTextJson: withMentionsOf(note.richTextJson, nodeIds),
      plainText: note.plainText,
      searchText: note.searchText,
      schemaVersion: note.schemaVersion,
      createdAt: note.createdAt,
      updatedAt: note.updatedAt,
    }));
    await m.createChildren(Note, copies);
    await m.createChildren(
      NoteVersion,
      copies.map((copy) => ({
        noteId: copy.id,
        versionNumber: 1,
        richTextJson: copy.richTextJson,
        plainText: copy.plainText,
        schemaVersion: copy.schemaVersion,
        createdAt: copy.updatedAt,
      })),
    );
    return ids;
  }

  async copyHighlights(m: StudyMutation, sourceStudyId: string): Promise<void> {
    const highlights = await Annotation.findAll({
      where: { studyId: sourceStudyId, ownerId: m.ownerId, deletedAt: null },
    });
    await m.createChildren(
      Annotation,
      highlights.map((highlight) => ({
        referenceId: highlight.referenceId,
        editionId: highlight.editionId,
        bookCode: highlight.bookCode,
        startChapter: highlight.startChapter,
        endChapter: highlight.endChapter,
        anchorJson: highlight.anchorJson,
        colorToken: highlight.colorToken,
        label: highlight.label,
        createdAt: highlight.createdAt,
        updatedAt: highlight.updatedAt,
      })),
    );
  }
}

/**
 * The document with each mention of a copied node naming the copy. A mention of a deleted node
 * keeps its id, which is no node of the copy either, so it still reads as deleted.
 */
function withMentionsOf(
  document: NoteDocument,
  nodeIds: ReadonlyMap<string, string>,
): NoteDocument {
  const visit = (value: unknown): unknown => {
    if (Array.isArray(value)) return value.map(visit);
    if (value === null || typeof value !== 'object') return value;
    const node = value as Record<string, unknown>;
    if (node.type === 'nodeMention') {
      const attrs = node.attrs as { nodeId: string };
      return { ...node, attrs: { ...attrs, nodeId: nodeIds.get(attrs.nodeId) ?? attrs.nodeId } };
    }
    return Object.fromEntries(Object.entries(node).map(([key, child]) => [key, visit(child)]));
  };
  return visit(document) as NoteDocument;
}
