import { Body, Controller, Header, HttpCode, Inject, Post, Req, Res } from '@nestjs/common';
import {
  type MeResponse,
  otpStartRequestSchema,
  type OtpStartResponse,
  otpVerifyRequestSchema,
  passwordResetRequestSchema,
  passwordSignInRequestSchema,
  passwordSignUpRequestSchema,
} from '@bible-artisan/contracts';
import { parseBody } from '../../common/validation/parse-body';
import { ENV } from '../../config/config.module';
import type { Env } from '../../config/env';
import { AuthService } from './auth.service';
import { PasswordAuthService } from './password-auth.service';
import { Public } from './public.decorator';
import { clearSessionCookie, readSessionToken, serializeSessionCookie } from './session-cookie';
import { SESSION_ABSOLUTE_TTL_MS, SessionService } from './session.service';

interface CookieRequest {
  headers: Record<string, string | string[] | undefined>;
}
interface HeaderResponse {
  setHeader(name: string, value: string): void;
}

/** Sign-up, sign-in and sign-out (FR-AUTH-001/002). Public: these establish the session. */
@Public()
@Controller('auth')
export class AuthController {
  constructor(
    private readonly auth: AuthService,
    private readonly passwords: PasswordAuthService,
    private readonly sessions: SessionService,
    @Inject(ENV) private readonly env: Env,
  ) {}

  @Post('password/sign-up')
  @HttpCode(201)
  @Header('Cache-Control', 'no-store')
  async signUp(
    @Body() body: unknown,
    @Req() req: CookieRequest,
    @Res({ passthrough: true }) res: HeaderResponse,
  ): Promise<MeResponse> {
    const { email, password } = parseBody(passwordSignUpRequestSchema, body);
    const presented = readSessionToken(req.headers.cookie);
    const { user, token } = await this.passwords.signUp(email, password, presented);
    this.setSession(res, token);
    return user;
  }

  @Post('password/sign-in')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  async signIn(
    @Body() body: unknown,
    @Req() req: CookieRequest,
    @Res({ passthrough: true }) res: HeaderResponse,
  ): Promise<MeResponse> {
    const { email, password } = parseBody(passwordSignInRequestSchema, body);
    const presented = readSessionToken(req.headers.cookie);
    const { user, token } = await this.passwords.signIn(email, password, presented);
    this.setSession(res, token);
    return user;
  }

  @Post('password/reset')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  async reset(
    @Body() body: unknown,
    @Req() req: CookieRequest,
    @Res({ passthrough: true }) res: HeaderResponse,
  ): Promise<MeResponse> {
    const { challengeId, code, password } = parseBody(passwordResetRequestSchema, body);
    const { user, token } = await this.auth.resetPassword(
      challengeId,
      code,
      password,
      readSessionToken(req.headers.cookie),
    );
    this.setSession(res, token);
    return user;
  }

  @Post('otp/start')
  @HttpCode(202)
  @Header('Cache-Control', 'no-store')
  async start(@Body() body: unknown): Promise<OtpStartResponse> {
    const { email } = parseBody(otpStartRequestSchema, body);
    const result = await this.auth.start(email);
    return {
      challengeId: result.challengeId,
      expiresAt: result.expiresAt.toISOString(),
      resendAvailableAt: result.resendAvailableAt.toISOString(),
    };
  }

  @Post('otp/verify')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  async verify(
    @Body() body: unknown,
    @Req() req: CookieRequest,
    @Res({ passthrough: true }) res: HeaderResponse,
  ): Promise<MeResponse> {
    const { challengeId, code } = parseBody(otpVerifyRequestSchema, body);
    const { user, token } = await this.auth.verify(
      challengeId,
      code,
      readSessionToken(req.headers.cookie),
    );
    this.setSession(res, token);
    return user;
  }

  @Post('logout')
  @HttpCode(204)
  async logout(
    @Req() req: CookieRequest,
    @Res({ passthrough: true }) res: HeaderResponse,
  ): Promise<void> {
    const token = readSessionToken(req.headers.cookie);
    if (token) await this.sessions.revoke(token);
    res.setHeader('Set-Cookie', clearSessionCookie({ secure: this.env.SESSION_COOKIE_SECURE }));
  }

  private setSession(res: HeaderResponse, token: string): void {
    res.setHeader(
      'Set-Cookie',
      serializeSessionCookie(token, {
        maxAgeSeconds: SESSION_ABSOLUTE_TTL_MS / 1000,
        secure: this.env.SESSION_COOKIE_SECURE,
      }),
    );
  }
}
