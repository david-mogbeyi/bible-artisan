import { Body, Controller, Delete, Header, HttpCode, Post, Put } from '@nestjs/common';
import {
  type RecoveryCodesResponse,
  startTwoStepRequestSchema,
  type StartTwoStepResponse,
  enableTwoStepRequestSchema,
  twoStepProofRequestSchema,
} from '@bible-artisan/contracts';
import { TwoStepError, UnauthenticatedError } from '../../../common/errors/domain-errors';
import { parseBody } from '../../../common/validation/parse-body';
import { User } from '../../../database/models/user.model';
import { CurrentSessionId, CurrentUserId } from '../current-user.decorator';
import { PasswordAuthService } from '../password-auth.service';
import { TwoStepService } from './two-step.service';

/** Two-step sign-in, for the signed-in user. A device left signed in is not enough for any of it. */
@Controller('me/two-step')
export class TwoStepController {
  constructor(
    private readonly passwords: PasswordAuthService,
    private readonly twoStep: TwoStepService,
  ) {}

  /** Needs the password and a confirmed email. Answers with the secret for an authenticator app. */
  @Post('start')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  async start(
    @CurrentUserId() userId: string,
    @Body() body: unknown,
  ): Promise<StartTwoStepResponse> {
    const { password } = parseBody(startTwoStepRequestSchema, body);
    await this.passwords.verifyOwn(userId, password);
    const user = await User.findByPk(userId);
    if (!user) throw new UnauthenticatedError();
    // An account can be opened with someone else's email. Choosing a new password with an emailed
    // code gives it back to them, and two-step sign-in must not stand in the way of that.
    if (user.authSubject === null) throw new TwoStepError('EMAIL_NOT_CONFIRMED');
    return this.twoStep.start(userId, user.normalizedEmail);
  }

  /** Needs a code from the app. Every other device is signed out. Answers with the recovery codes. */
  @Put()
  @Header('Cache-Control', 'no-store')
  async enable(
    @CurrentUserId() userId: string,
    @CurrentSessionId() sessionId: string,
    @Body() body: unknown,
  ): Promise<RecoveryCodesResponse> {
    const { code } = parseBody(enableTwoStepRequestSchema, body);
    return { recoveryCodes: await this.twoStep.enable(userId, sessionId, code) };
  }

  /** Needs the password and a code. The old recovery codes stop working. */
  @Post('recovery-codes')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  async renewRecoveryCodes(
    @CurrentUserId() userId: string,
    @Body() body: unknown,
  ): Promise<RecoveryCodesResponse> {
    const { password, code } = parseBody(twoStepProofRequestSchema, body);
    await this.passwords.verifyOwn(userId, password);
    return { recoveryCodes: await this.twoStep.renewRecoveryCodes(userId, code) };
  }

  /** Needs the password and a code. */
  @Delete()
  @HttpCode(204)
  async disable(@CurrentUserId() userId: string, @Body() body: unknown): Promise<void> {
    const { password, code } = parseBody(twoStepProofRequestSchema, body);
    await this.passwords.verifyOwn(userId, password);
    await this.twoStep.disable(userId, code);
  }
}
