import { Injectable } from '@nestjs/common';
import { type PreferencesResponse, updatePreferencesRequestSchema } from '@bible-artisan/contracts';
import { ForeignKeyConstraintError, Transaction } from 'sequelize';
import {
  RevisionConflictError,
  UnauthenticatedError,
  ValidationError,
} from '../../common/errors/domain-errors';
import type { MutationRequestInfo } from '../../common/mutation/mutation-request';
import { MutationResult, MutationService } from '../../common/mutation/mutation.service';
import { requireExpectedRevision } from '../../common/revision/expected-revision';
import { parseBody } from '../../common/validation/parse-body';
import { User } from '../../database/models/user.model';

/** What the user chose about how the app looks and calls them. The owner is the session's. */
@Injectable()
export class PreferencesService {
  constructor(private readonly mutations: MutationService) {}

  async get(userId: string): Promise<PreferencesResponse> {
    const user = await User.findByPk(userId);
    if (!user) throw new UnauthenticatedError();
    return preferencesOf(user);
  }

  async update(userId: string, mutation: MutationRequestInfo): Promise<MutationResult> {
    const expectedRevision = requireExpectedRevision(mutation.body);
    const { displayName, timezone, readingSize, defaultEditionId } = parseBody(
      updatePreferencesRequestSchema,
      mutation.body,
    );
    try {
      return await this.mutations.executeForOwner(userId, mutation, async (transaction) => {
        const user = await User.findByPk(userId, { transaction, lock: Transaction.LOCK.UPDATE });
        if (!user) throw new UnauthenticatedError();
        if (user.preferencesRevision !== expectedRevision) {
          throw new RevisionConflictError(user.preferencesRevision);
        }
        await user.update(
          {
            displayName: displayName || null,
            timezone,
            readingSize,
            defaultEditionId,
            preferencesRevision: expectedRevision + 1,
          },
          { transaction },
        );
        return { status: 200, body: preferencesOf(user) };
      });
    } catch (error) {
      // Its foreign key is the check that the translation exists.
      if (error instanceof ForeignKeyConstraintError) {
        const message = 'That translation is not available';
        throw new ValidationError(undefined, { defaultEditionId: [message] });
      }
      throw error;
    }
  }
}

function preferencesOf(user: User): PreferencesResponse {
  return {
    displayName: user.displayName,
    timezone: user.timezone,
    readingSize: user.readingSize,
    defaultEditionId: user.defaultEditionId,
    revision: user.preferencesRevision,
  };
}
