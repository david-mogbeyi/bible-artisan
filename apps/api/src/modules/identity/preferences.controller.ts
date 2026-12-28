import { Controller, Get, Header, Put } from '@nestjs/common';
import { type PreferencesResponse } from '@bible-artisan/contracts';
import { MutationRequest, type MutationRequestInfo } from '../../common/mutation/mutation-request';
import { MutationResult } from '../../common/mutation/mutation.service';
import { CurrentUserId } from './current-user.decorator';
import { PreferencesService } from './preferences.service';

/**
 * `/v1/me/preferences`: the owner is the session's; the PUT needs the preferences revision as
 * `expectedRevision` and takes an `Idempotency-Key`.
 */
@Controller('me/preferences')
export class PreferencesController {
  constructor(private readonly preferences: PreferencesService) {}

  @Get()
  @Header('Cache-Control', 'no-store')
  get(@CurrentUserId() userId: string): Promise<PreferencesResponse> {
    return this.preferences.get(userId);
  }

  @Put()
  update(
    @CurrentUserId() userId: string,
    @MutationRequest() mutation: MutationRequestInfo,
  ): Promise<MutationResult> {
    return this.preferences.update(userId, mutation);
  }
}
