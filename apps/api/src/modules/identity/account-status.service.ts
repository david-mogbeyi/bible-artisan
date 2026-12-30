import { Injectable } from '@nestjs/common';
import { User } from '../../database/models/user.model';

/** Whether an account is still there, for a module serving something of its owner without a session. */
@Injectable()
export class AccountStatusService {
  /** False from the moment its deletion was confirmed, before anything is purged. */
  async isActive(userId: string): Promise<boolean> {
    return (await User.count({ where: { id: userId, deletionRequestedAt: null } })) === 1;
  }
}
