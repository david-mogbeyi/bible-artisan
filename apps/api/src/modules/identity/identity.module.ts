import { Module } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { ENV } from '../../config/config.module';
import type { Env } from '../../config/env';
import { MutationModule } from '../../common/mutation/mutation.module';
import { AccountStatusService } from './account-status.service';
import { AuthController } from './auth.controller';
import { NotificationEmailModule } from './email/notification-email.module';
import { AuthService } from './auth.service';
import { ClaudeConnectionController } from './claude-connection.controller';
import { ClaudeConnectionService } from './claude-connection.service';
import { GoogleAuthService } from './google/google-auth.service';
import { GOOGLE_CLIENT, type GoogleClient, HttpGoogleClient } from './google/google-client';
import { GoogleController } from './google/google.controller';
import { MeController } from './me.controller';
import { DevOtpProvider } from './otp/dev-otp.provider';
import { OTP_PROVIDER, type OtpProvider } from './otp/otp-provider';
import { StytchOtpProvider } from './otp/stytch-otp.provider';
import { PasswordAuthService } from './password-auth.service';
import { PreferencesController } from './preferences.controller';
import { PreferencesService } from './preferences.service';
import { SessionGuard } from './session.guard';
import { SessionService } from './session.service';
import { TwoStepController } from './two-step/two-step.controller';
import { TwoStepService } from './two-step/two-step.service';
import { UserAiConsentService } from './user-ai-consent.service';

/**
 * Identity bounded context (PRD §26). Owns `user`, `user_password`, `auth_challenge`,
 * `auth_session` and `claude_connection`: password sign-in, emailed codes, sessions, and the global default-deny SessionGuard that gives every private route
 * its owner (`@CurrentUserId()`).
 */
@Module({
  imports: [MutationModule, NotificationEmailModule],
  controllers: [
    AuthController,
    MeController,
    TwoStepController,
    GoogleController,
    PreferencesController,
    ClaudeConnectionController,
  ],
  providers: [
    AuthService,
    TwoStepService,
    GoogleAuthService,
    {
      provide: GOOGLE_CLIENT,
      inject: [ENV],
      useFactory: (env: Env): GoogleClient | null =>
        env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET
          ? new HttpGoogleClient({
              clientId: env.GOOGLE_CLIENT_ID,
              clientSecret: env.GOOGLE_CLIENT_SECRET,
              redirectUri: `${env.API_PUBLIC_URL}/v1/auth/google/callback`,
            })
          : null,
    },
    PasswordAuthService,
    PreferencesService,
    SessionService,
    ClaudeConnectionService,
    UserAiConsentService,
    AccountStatusService,
    { provide: APP_GUARD, useClass: SessionGuard },
    {
      provide: OTP_PROVIDER,
      inject: [ENV],
      useFactory: (env: Env): OtpProvider => {
        if (env.OTP_PROVIDER === 'stytch') {
          // env validation guarantees both credentials are present for `stytch`.
          if (!env.STYTCH_PROJECT_ID || !env.STYTCH_SECRET) {
            throw new Error('Stytch credentials are not configured');
          }
          return new StytchOtpProvider({
            apiUrl: env.STYTCH_API_URL,
            projectId: env.STYTCH_PROJECT_ID,
            secret: env.STYTCH_SECRET,
          });
        }
        return new DevOtpProvider(env.NODE_ENV);
      },
    },
  ],
  exports: [SessionService, UserAiConsentService, ClaudeConnectionService, AccountStatusService],
})
export class IdentityModule {}
