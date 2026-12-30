import { Injectable } from '@nestjs/common';
import { PATH_EVENT_TYPES } from '@bible-artisan/contracts';
import { Op } from 'sequelize';
import { isUuid } from '../../common/validation/uuid';
import { StudyEvent } from '../../database/models/study-event.model';

/** One recorded event as the AI context reads it: type and time, never its payload. */
export interface RecentEvent {
  id: string;
  sequence: string;
  eventType: string;
  occurredAt: Date;
}

/** One event of a study's path, with the ids it names. Never text. */
export interface PathEvent {
  id: string;
  sequence: string;
  type: string;
  nodeId: string | null;
  fromNodeId: string | null;
  versionId: string | null;
  correlationId: string | null;
  occurredAt: string;
  recordedAt: string;
  edgeId: string | null;
  /** The node this one was changed from ("Change to…"). */
  changedFromNodeId: string | null;
  duplicateOfNodeId: string | null;
  /** An accepted suggestion's outcome: `created`, or that it was there already. */
  outcome: string | null;
}

function idIn(payload: Record<string, unknown>, key: string): string | null {
  const value = payload[key];
  return isUuid(value) ? value.toLowerCase() : null;
}

/**
 * Read side of the Study Thread for other modules (BIB-39: the AI context assembler reads recent
 * events here instead of querying `study_event`). The caller has already resolved the study as
 * the owner's; both ids are in the filter regardless.
 */
@Injectable()
export class ThreadReadService {
  /**
   * The visible events about one node or any of its versions, oldest first (BIB-45: the
   * deterministic reasoning path). Type, time and the version they record; never the payload.
   */
  async nodeHistory(
    ownerId: string,
    studyId: string,
    nodeId: string,
    versionIds: readonly string[],
    limit: number,
  ): Promise<(RecentEvent & { versionId: string | null })[]> {
    const rows = await StudyEvent.findAll({
      where: {
        ownerId,
        studyId,
        visibility: 'visible',
        [Op.or]: [{ nodeId }, ...(versionIds.length > 0 ? [{ versionId: [...versionIds] }] : [])],
      },
      attributes: ['id', 'sequence', 'eventType', 'occurredAt', 'versionId'],
      order: [['sequence', 'ASC']],
      limit,
    });
    return rows.map((row) => ({
      id: row.id,
      sequence: row.sequence,
      eventType: row.eventType,
      occurredAt: row.occurredAt,
      versionId: row.versionId,
    }));
  }

  /** Every visible event of the study's path (`PATH_EVENT_TYPES`), oldest first (ADR 0004). */
  async pathEvents(ownerId: string, studyId: string): Promise<PathEvent[]> {
    const rows = await StudyEvent.findAll({
      where: { ownerId, studyId, visibility: 'visible', eventType: [...PATH_EVENT_TYPES] },
      order: [['sequence', 'ASC']],
    });
    return rows.map((row) => ({
      id: row.id,
      sequence: row.sequence,
      type: row.eventType,
      nodeId: row.nodeId,
      fromNodeId: row.fromNodeId,
      versionId: row.versionId,
      correlationId: row.correlationId,
      occurredAt: row.occurredAt.toISOString(),
      recordedAt: row.recordedAt.toISOString(),
      edgeId: idIn(row.payloadJson, 'edgeId'),
      changedFromNodeId: idIn(row.payloadJson, 'convertedFromNodeId'),
      duplicateOfNodeId: idIn(row.payloadJson, 'duplicateOfNodeId'),
      outcome: typeof row.payloadJson.outcome === 'string' ? row.payloadJson.outcome : null,
    }));
  }

  /** The nodes that were AI's in the study this one was duplicated from; empty for any other. */
  async copiedFromAi(ownerId: string, studyId: string): Promise<string[]> {
    const created = await StudyEvent.findOne({
      where: { ownerId, studyId, eventType: 'study_created' },
      order: [['sequence', 'ASC']],
    });
    const ids = created?.payloadJson.fromAiNodeIds;
    return Array.isArray(ids) ? ids.filter(isUuid) : [];
  }

  async recentEvents(ownerId: string, studyId: string, limit: number): Promise<RecentEvent[]> {
    const rows = await StudyEvent.findAll({
      where: { ownerId, studyId },
      attributes: ['id', 'sequence', 'eventType', 'occurredAt'],
      order: [['sequence', 'DESC']],
      limit,
    });
    return rows.map((row) => ({
      id: row.id,
      sequence: row.sequence,
      eventType: row.eventType,
      occurredAt: row.occurredAt,
    }));
  }
}
