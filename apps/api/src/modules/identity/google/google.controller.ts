import {
  Body,
  Controller,
  Delete,
  Get,
  Header,
  HttpCode,
  Inject,
  Logger,
  Post,
  Query,
  Redirect,
  Req,
  Res,
} from '@nestjs/common';
import {
  connectGoogleRequestSchema,
  disconnectGoogleRequestSchema,
  type GoogleProblem,
  type SignInOptionsResponse,
  type StartGoogleResponse,
} from '@bible-artisan/contracts';
import { NotFoundError } from '../../../common/errors/domain-errors';
import { parseBody } from '../../../common/validation/parse-body';
import { ENV } from '../../../config/config.module';
import type { Env } from '../../../config/env';
import { correlationIdOf, errorTypeOf } from '../../observability/correlation';
import { CurrentSessionId, CurrentUserId } from '../current-user.decorator';
import { deviceLabel } from '../device-label';
import { PasswordAuthService } from '../password-auth.service';
import { Public } from '../public.decorator';
import { readSessionToken, serializeSessionCookie } from '../session-cookie';
import { SESSION_ABSOLUTE_TTL_MS, SessionService } from '../session.service';
import { GOOGLE_CLIENT, type GoogleClient } from './google-client';
import { GoogleAuthService, GoogleRefusal } from './google-auth.service';
import {
  GOOGLE_FLOW_COOKIE,
  GOOGLE_FLOW_TTL_SECONDS,
  GoogleFlowCookie,
  pageOf,
} from './google-flow';

interface CookieRequest {
  headers: Record<string, string | string[] | undefined>;
}
interface HeaderResponse {
  setHeader(name: string, value: string | string[]): void;
}
interface Destination {
  url: string;
}

/** Sign-in with Google. The browser itself visits `start` and `callback`, so both redirect. */
@Controller()
export class GoogleController {
  private readonly logger = new Logger('GoogleSignIn');
  private readonly flows: GoogleFlowCookie;

  constructor(
    @Inject(GOOGLE_CLIENT) private readonly google: GoogleClient | null,
    @Inject(ENV) private readonly env: Env,
    private readonly auth: GoogleAuthService,
    private readonly passwords: PasswordAuthService,
    private readonly sessions: SessionService,
  ) {
    this.flows = new GoogleFlowCookie(env.GOOGLE_CLIENT_SECRET ?? '');
  }

  /** What the sign-in page can offer. */
  @Public()
  @Get('auth/options')
  options(): SignInOptionsResponse {
    return { google: this.google !== null };
  }

  @Public()
  @Get('auth/google/start')
  @Header('Cache-Control', 'no-store')
  @Redirect()
  start(
    @Query('next') next: unknown,
    @Res({ passthrough: true }) res: HeaderResponse,
  ): Destination {
    return { url: this.begin(pageOf(this.env.WEB_APP_URL, next), null, res) };
  }

  /** Google sends the browser back here. Always ends on a page of the web app. */
  @Public()
  @Get('auth/google/callback')
  @Header('Cache-Control', 'no-store')
  @Redirect()
  async callback(
    @Query() query: Record<string, unknown>,
    @Req() req: CookieRequest,
    @Res({ passthrough: true }) res: HeaderResponse,
  ): Promise<Destination> {
    const google = this.requireGoogle();
    const flow = this.flows.read(req.headers.cookie, query.state);
    // This trip is over, whatever comes of it. Another tab's may still be on its way.
    const cookies = flow ? [this.flowCookie('', 0)] : [];
    if (flow) res.setHeader('Set-Cookie', cookies);
    const presentedToken = readSessionToken(req.headers.cookie);
    try {
      if (!flow) throw new GoogleRefusal('failed');
      // The user chose not to go on.
      if (query.error === 'access_denied') throw new GoogleRefusal('cancelled');
      if (typeof query.code !== 'string') throw new GoogleRefusal('failed');
      const identity = await google.identify(query.code, flow.nonce);
      if (flow.userId) {
        // Still the same user: they may have signed out, or in as someone else, on the way.
        const session = presentedToken ? await this.sessions.resolve(presentedToken) : null;
        if (session?.userId !== flow.userId) throw new GoogleRefusal('failed');
        await this.auth.connect(session, identity);
        return this.page('/settings', { google: 'connected' });
      }
      const { token } = await this.auth.signIn(identity, {
        presentedToken,
        deviceLabel: deviceLabel(req.headers['user-agent']),
      });
      const maxAgeSeconds = SESSION_ABSOLUTE_TTL_MS / 1000;
      const secure = this.env.SESSION_COOKIE_SECURE;
      res.setHeader('Set-Cookie', [
        ...cookies,
        serializeSessionCookie(token, { maxAgeSeconds, secure }),
      ]);
      return this.page(flow.next);
    } catch (error) {
      // Too late, or another tab's trip took its place: a signed-in user was on Settings.
      const inSettings = flow
        ? flow.userId !== null
        : presentedToken !== undefined && (await this.sessions.resolve(presentedToken)) !== null;
      return this.refused(error, req, inSettings, flow?.next);
    }
  }

  /** Needs the password. Answers with where to go; Google sends the browser back to Settings. */
  @Post('me/google/start')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  async connect(
    @CurrentUserId() userId: string,
    @Body() body: unknown,
    @Res({ passthrough: true }) res: HeaderResponse,
  ): Promise<StartGoogleResponse> {
    const { password } = parseBody(connectGoogleRequestSchema, body);
    this.requireGoogle();
    await this.passwords.verifyOwn(userId, password);
    return { url: this.begin('/settings', userId, res) };
  }

  /** Needs the password, so an account always keeps a way in. Signs every other device out. */
  @Delete('me/google')
  @HttpCode(204)
  async disconnect(
    @CurrentUserId() userId: string,
    @CurrentSessionId() sessionId: string,
    @Body() body: unknown,
  ): Promise<void> {
    const { password } = parseBody(disconnectGoogleRequestSchema, body);
    await this.passwords.verifyOwn(userId, password);
    await this.auth.disconnect(userId, sessionId);
  }

  private begin(next: string, userId: string | null, res: HeaderResponse): string {
    const google = this.requireGoogle();
    const { flow, value } = this.flows.start(next, userId);
    res.setHeader('Set-Cookie', this.flowCookie(value, GOOGLE_FLOW_TTL_SECONDS));
    return google.authorizationUrl(flow.state, flow.nonce);
  }

  private refused(
    error: unknown,
    req: CookieRequest,
    inSettings: boolean,
    next = '/',
  ): Destination {
    let problem: GoogleProblem = 'failed';
    if (error instanceof GoogleRefusal) problem = error.problem;
    else {
      this.logger.warn('google_sign_in_failed', {
        correlationId: correlationIdOf(req),
        errorType: errorTypeOf(error),
      });
    }
    return inSettings
      ? this.page('/settings', { google: problem })
      : this.page('/sign-in', { problem, next });
  }

  private page(path: string, query: Record<string, string> = {}): Destination {
    const search = new URLSearchParams(query).toString();
    return { url: `${this.env.WEB_APP_URL}${path}${search ? `?${search}` : ''}` };
  }

  private requireGoogle(): GoogleClient {
    if (!this.google) throw new NotFoundError();
    return this.google;
  }

  /** Lax, so it comes along when Google sends the browser back. */
  private flowCookie(value: string, maxAgeSeconds: number): string {
    return [
      `${GOOGLE_FLOW_COOKIE}=${value}`,
      'Path=/v1/auth/google',
      `Max-Age=${maxAgeSeconds}`,
      'HttpOnly',
      ...(this.env.SESSION_COOKIE_SECURE ? ['Secure'] : []),
      'SameSite=Lax',
    ].join('; ');
  }
}
