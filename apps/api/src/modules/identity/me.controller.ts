import {
  Body,
  Controller,
  Delete,
  Get,
  Header,
  HttpCode,
  Inject,
  Param,
  Post,
  Put,
  Res,
} from '@nestjs/common';
import {
  ACCOUNT_PURGE_WITHIN_DAYS,
  type AccountSecurityResponse,
  changeEmailRequestSchema,
  changePasswordRequestSchema,
  confirmEmailRequestSchema,
  deleteAccountRequestSchema,
  type DeleteAccountResponse,
  type MeResponse,
  type OtpStartResponse,
  startEmailChangeRequestSchema,
} from '@bible-artisan/contracts';
import { NotFoundError, UnauthenticatedError } from '../../common/errors/domain-errors';
import { parseBody } from '../../common/validation/parse-body';
import { ParseResourceIdPipe } from '../../common/validation/resource-id';
import { ENV } from '../../config/config.module';
import type { Env } from '../../config/env';
import { User } from '../../database/models/user.model';
import { UserPassword } from '../../database/models/user-password.model';
import { AuthService } from './auth.service';
import { CurrentSessionId, CurrentUserId } from './current-user.decorator';
import { GOOGLE_CLIENT, type GoogleClient } from './google/google-client';
import { PasswordAuthService } from './password-auth.service';
import { clearSessionCookie } from './session-cookie';
import { SessionService } from './session.service';
import { TwoStepService } from './two-step/two-step.service';

interface HeaderResponse {
  setHeader(name: string, value: string): void;
}

const DAY_MS = 24 * 60 * 60 * 1000;

/** The signed-in user (authenticated by the global SessionGuard). */
@Controller('me')
export class MeController {
  constructor(
    private readonly auth: AuthService,
    private readonly passwords: PasswordAuthService,
    private readonly sessions: SessionService,
    private readonly twoStep: TwoStepService,
    @Inject(GOOGLE_CLIENT) private readonly google: GoogleClient | null,
    @Inject(ENV) private readonly env: Env,
  ) {}

  @Get()
  @Header('Cache-Control', 'no-store')
  async get(@CurrentUserId() userId: string): Promise<MeResponse> {
    const user = await User.findByPk(userId);
    if (!user) throw new UnauthenticatedError();
    return {
      id: user.id,
      email: user.normalizedEmail,
      displayName: user.displayName,
      timezone: user.timezone,
    };
  }

  /** What Settings shows about signing in to this account, and where it is signed in. */
  @Get('security')
  @Header('Cache-Control', 'no-store')
  async security(
    @CurrentUserId() userId: string,
    @CurrentSessionId() sessionId: string,
  ): Promise<AccountSecurityResponse> {
    const [user, passwords, sessions, twoStep] = await Promise.all([
      User.findByPk(userId),
      UserPassword.count({ where: { userId } }),
      this.sessions.list(userId),
      this.twoStep.status(userId),
    ]);
    if (!user) throw new UnauthenticatedError();
    return {
      emailConfirmed: user.authSubject !== null,
      hasPassword: passwords > 0,
      twoStep,
      google: { available: this.google !== null, connected: user.googleSubject !== null },
      devices: sessions.map((session) => ({
        id: session.id,
        label: session.deviceLabel,
        signedInAt: session.createdAt.toISOString(),
        lastSeenAt: session.lastSeenAt.toISOString(),
        current: session.id === sessionId,
      })),
    };
  }

  /** Needs the current password. Every other device is signed out; this one stays signed in. */
  @Put('password')
  @HttpCode(204)
  async changePassword(
    @CurrentUserId() userId: string,
    @CurrentSessionId() sessionId: string,
    @Body() body: unknown,
  ): Promise<void> {
    const { currentPassword, newPassword } = parseBody(changePasswordRequestSchema, body);
    await this.passwords.changePassword(userId, sessionId, currentPassword, newPassword);
  }

  /** Emails a code to the address the user wants to change to. */
  @Post('email/start')
  @HttpCode(202)
  @Header('Cache-Control', 'no-store')
  async startEmailChange(
    @CurrentUserId() userId: string,
    @Body() body: unknown,
  ): Promise<OtpStartResponse> {
    const { email, password } = parseBody(startEmailChangeRequestSchema, body);
    const started = await this.auth.startEmailChange(userId, email, password);
    return {
      challengeId: started.challengeId,
      expiresAt: started.expiresAt.toISOString(),
      resendAvailableAt: started.resendAvailableAt.toISOString(),
    };
  }

  /** Changes the email to the one the code was sent to. */
  @Put('email')
  @Header('Cache-Control', 'no-store')
  async changeEmail(@CurrentUserId() userId: string, @Body() body: unknown): Promise<MeResponse> {
    const { challengeId, code, password } = parseBody(changeEmailRequestSchema, body);
    return this.auth.changeEmail(userId, challengeId, code, password);
  }

  /** Confirms the account's own email with a code from `POST /v1/auth/otp/start`. */
  @Post('email/confirm')
  @HttpCode(204)
  async confirmEmail(@CurrentUserId() userId: string, @Body() body: unknown): Promise<void> {
    const { challengeId, code } = parseBody(confirmEmailRequestSchema, body);
    await this.auth.confirmEmail(userId, challengeId, code);
  }

  /** Signs out every device but this one. */
  @Delete('devices')
  @HttpCode(204)
  async signOutOthers(
    @CurrentUserId() userId: string,
    @CurrentSessionId() sessionId: string,
  ): Promise<void> {
    await this.sessions.revokeOthers(userId, sessionId);
  }

  /** Signs out one of the user's own devices. Another user's, an absent or a malformed id is 404. */
  @Delete('devices/:deviceId')
  @HttpCode(204)
  async signOutDevice(
    @CurrentUserId() userId: string,
    @Param('deviceId', ParseResourceIdPipe) deviceId: string,
  ): Promise<void> {
    if (!(await this.sessions.revokeOwned(userId, deviceId))) throw new NotFoundError();
  }

  /**
   * Deletes the account (BIB-48; FR-PRIVACY-001). Needs a fresh code sent to the account's own
   * email (`POST /v1/auth/otp/start`). Sign-in and every session stop at once; the worker purges
   * the account's private data and export files within seven days. The session cookie is cleared.
   */
  @Delete()
  @HttpCode(202)
  @Header('Cache-Control', 'no-store')
  async delete(
    @CurrentUserId() userId: string,
    @Body() body: unknown,
    @Res({ passthrough: true }) res: HeaderResponse,
  ): Promise<DeleteAccountResponse> {
    const { challengeId, code } = parseBody(deleteAccountRequestSchema, body);
    const { deletionRequestedAt } = await this.auth.confirmAccountDeletion(
      userId,
      challengeId,
      code,
    );
    res.setHeader('Set-Cookie', clearSessionCookie({ secure: this.env.SESSION_COOKIE_SECURE }));
    return {
      deletionRequestedAt: deletionRequestedAt.toISOString(),
      purgeBy: new Date(
        deletionRequestedAt.getTime() + ACCOUNT_PURGE_WITHIN_DAYS * DAY_MS,
      ).toISOString(),
    };
  }
}
