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
import { NotificationEmailService } from './email/notification-email.service';

/** What the user chose about how the app looks and calls them. The owner is the session's. */
@Injectable()
export class PreferencesService {
  constructor(
    private readonly mutations: MutationService,
    private readonly emails: NotificationEmailService,
  ) {}

  async get(userId: string): Promise<PreferencesResponse> {
    const user = await User.findByPk(userId);
    if (!user) throw new UnauthenticatedError();
    return this.preferencesOf(user);
  }

  async update(userId: string, mutation: MutationRequestInfo): Promise<MutationResult> {
    const expectedRevision = requireExpectedRevision(mutation.body);
    const {
      displayName,
      expectedRevision: _checked,
      ...choices
    } = parseBody(updatePreferencesRequestSchema, mutation.body);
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
            ...choices,
            preferencesRevision: expectedRevision + 1,
          },
          { transaction },
        );
        return { status: 200, body: this.preferencesOf(user) };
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

  private preferencesOf(user: User): PreferencesResponse {
    return {
      displayName: user.displayName,
      timezone: user.timezone,
      readingSize: user.readingSize,
      defaultEditionId: user.defaultEditionId,
      signInEmails: user.signInEmails,
      reminderEmails: user.reminderEmails,
      emailsAvailable: this.emails.available,
      revision: user.preferencesRevision,
    };
  }
}
