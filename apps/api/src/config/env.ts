import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { z } from 'zod';

/**
 * Invalid process configuration. The message names each offending variable and why, never its
 * value. `variables` holds the names alone, for the content-free startup failure log.
 */
export class InvalidConfigError extends Error {
  constructor(
    readonly variables: readonly string[],
    detail: string,
  ) {
    super(`Invalid environment configuration: ${detail}`);
    this.name = 'InvalidConfigError';
  }
}

/** 'true'/'false' env strings to booleans; anything else is a config error. */
const booleanFlag = z.enum(['true', 'false']).transform((value) => value === 'true');

/** The local web app; the HTTP API's CORS/CSRF allowlist when CORS_ALLOWED_ORIGINS is unset outside production. */
const DEV_WEB_ORIGIN = 'http://localhost:3000';

/** Seals two-step secrets in development and tests only (`twoStepKey`). */
const DEV_TWO_STEP_KEY = createHash('sha256')
  .update('bible-artisan development-only two-step key')
  .digest();

/** Standard base64 of exactly 32 bytes (`openssl rand -base64 32`). */
const SECRET_32_BYTES = /^[A-Za-z0-9+/]{43}=$/;

/**
 * The cursor secret outside production when CURSOR_SECRET is unset: fixed and public, so local
 * and test cursors survive restarts. Never used in production (`cursorSecret` refuses).
 */
const DEV_CURSOR_SECRET = createHash('sha256')
  .update('bible-artisan development-only library cursor secret')
  .digest();

const envSchema = z
  .object({
    /**
     * Required, no default: production safety (dev OTP adapter refused, Secure cookies enforced)
     * keys off `production`, so a deploy that forgot to set it must refuse to start rather than
     * silently run as `development` (fail closed).
     */
    NODE_ENV: z.enum(['development', 'test', 'production'], {
      error: (issue) =>
        issue.input === undefined
          ? 'is required (development, test, or production)'
          : 'must be development, test, or production',
    }),
    API_PORT: z.coerce.number().int().positive().default(4000),
    /**
     * Browser origins allowed to call the API with credentials. They also gate every mutation
     * (CSRF, `requireTrustedOrigin`), so each entry must be an exact bare origin. Only the HTTP
     * API reads it, through `httpAllowedOrigins` (required there in production, local web app
     * fallback elsewhere); the worker has no HTTP surface and may leave it unset.
     */
    CORS_ALLOWED_ORIGINS: z
      .string()
      .optional()
      .transform((value, ctx) => (value === undefined ? undefined : parseOrigins(value, ctx))),
    DATABASE_URL: z.url(),
    LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'verbose']).default('info'),
    /** Email OTP adapter (BIB-10): `stytch` (managed provider) or `dev` (local/test only). */
    OTP_PROVIDER: z.enum(['stytch', 'dev']).default('dev'),
    STYTCH_API_URL: z.url().default('https://test.stytch.com'),
    STYTCH_PROJECT_ID: z.string().min(1).optional(),
    STYTCH_SECRET: z.string().min(1).optional(),
    /**
     * Encrypts the secrets of two-step sign-in: 32 random bytes in base64. Production without it
     * does not offer two-step sign-in; elsewhere a fixed key stands in. Losing or changing it leaves
     * only recovery codes to those who had turned it on.
     */
    TWO_STEP_KEY: z
      .string()
      .regex(SECRET_32_BYTES, { message: 'must be 32 bytes, base64 (openssl rand -base64 32)' })
      .transform((value) => Buffer.from(value, 'base64'))
      .optional(),
    /**
     * Emails about the account (a changed password or email, a new sign-in, reminders):
     * `disabled` (default: none are sent and Settings does not offer them) or `resend`.
     */
    EMAIL_PROVIDER: z.enum(['disabled', 'resend']).default('disabled'),
    RESEND_API_KEY: z.string().min(1).optional(),
    /** The sender, on a domain the email service has verified: `Name <address>` or an address. */
    EMAIL_FROM: z.string().min(1).optional(),
    /**
     * Sign-in with Google (an OAuth client of type "Web application"). Both or neither: without
     * them it is not offered.
     */
    GOOGLE_CLIENT_ID: z.string().min(1).optional(),
    GOOGLE_CLIENT_SECRET: z.string().min(1).optional(),
    /** This API's origin as browsers reach it, for the address Google sends them back to. */
    API_PUBLIC_URL: z
      .url()
      .default('http://localhost:4000')
      .transform((value) => value.replace(/\/+$/, '')),
    /** Where users can write for help. Published to them, so never a private address. */
    SUPPORT_EMAIL: z.email().optional(),
    /** The web app's origin, for links in emails. */
    WEB_APP_URL: z
      .url()
      .default(DEV_WEB_ORIGIN)
      .transform((value) => value.replace(/\/+$/, '')),
    /** Secure flag on the session cookie. `false` is allowed only outside production. */
    SESSION_COOKIE_SECURE: booleanFlag.default(true),
    /**
     * Key material for the library's encrypted cursors (BIB-21): 32 random bytes, base64. Only
     * the HTTP API reads it, through `cursorSecret` (required there in production, a fixed
     * development secret elsewhere). Rotating it only invalidates outstanding cursors (400, and
     * the web app restarts the list).
     */
    CURSOR_SECRET: z
      .string()
      .regex(SECRET_32_BYTES, { message: 'must be 32 bytes, base64 (openssl rand -base64 32)' })
      .transform((value) => Buffer.from(value, 'base64'))
      .optional(),
    /**
     * AI provider adapter (BIB-39/40, PRD section 38): `disabled` (default: no AI at all), `fake`
     * (deterministic, never leaves the process; development and tests only) or `anthropic`.
     */
    AI_PROVIDER: z.enum(['disabled', 'fake', 'anthropic']).default('disabled'),
    /**
     * The launch gate (PRD sections 29, 38): a real provider is used only once its retention,
     * training and region terms are verified and recorded. Until then `anthropic` behaves as
     * `disabled`: AI stays off and no private text leaves the system.
     */
    AI_PROVIDER_TERMS_APPROVED: booleanFlag.default(false),
    ANTHROPIC_API_KEY: z.string().min(1).optional(),
    AI_MODEL_ID: z.string().min(1).default('claude-sonnet-5-5'),
    /** Monthly AI spend cap across all users, in US dollars. At the cap AI pauses (section 25). */
    AI_MONTHLY_SPEND_CAP_USD: z.coerce.number().nonnegative().default(50),
  })
  .superRefine((env, ctx) => {
    if (env.NODE_ENV === 'production' && env.AI_PROVIDER === 'fake') {
      ctx.addIssue({
        code: 'custom',
        path: ['AI_PROVIDER'],
        message: 'the fake AI provider cannot run in production',
      });
    }
    if (env.AI_PROVIDER === 'anthropic' && !env.ANTHROPIC_API_KEY) {
      ctx.addIssue({
        code: 'custom',
        path: ['ANTHROPIC_API_KEY'],
        message: 'ANTHROPIC_API_KEY is required when AI_PROVIDER=anthropic',
      });
    }
    if (env.NODE_ENV === 'production' && env.OTP_PROVIDER === 'dev') {
      ctx.addIssue({
        code: 'custom',
        path: ['OTP_PROVIDER'],
        message: 'the dev OTP provider cannot run in production',
      });
    }
    if (env.OTP_PROVIDER === 'stytch' && (!env.STYTCH_PROJECT_ID || !env.STYTCH_SECRET)) {
      ctx.addIssue({
        code: 'custom',
        path: ['STYTCH_SECRET'],
        message: 'STYTCH_PROJECT_ID and STYTCH_SECRET are required when OTP_PROVIDER=stytch',
      });
    }
    if (env.EMAIL_PROVIDER === 'resend') {
      for (const name of ['RESEND_API_KEY', 'EMAIL_FROM'] as const) {
        if (env[name]) continue;
        ctx.addIssue({
          code: 'custom',
          path: [name],
          message: `${name} is required when EMAIL_PROVIDER=resend`,
        });
      }
    }
    const google = Boolean(env.GOOGLE_CLIENT_ID);
    if (google !== Boolean(env.GOOGLE_CLIENT_SECRET)) {
      ctx.addIssue({
        code: 'custom',
        path: [google ? 'GOOGLE_CLIENT_SECRET' : 'GOOGLE_CLIENT_ID'],
        message: 'GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET are set together or not at all',
      });
    }
    // Left at their local defaults, links in emails and the way back from Google lead nowhere.
    const publicUrls = {
      WEB_APP_URL: google || env.EMAIL_PROVIDER === 'resend',
      API_PUBLIC_URL: google,
    };
    for (const name of ['WEB_APP_URL', 'API_PUBLIC_URL'] as const) {
      if (env.NODE_ENV !== 'production' || !publicUrls[name]) continue;
      if (env[name].startsWith('https://')) continue;
      ctx.addIssue({
        code: 'custom',
        path: [name],
        message: 'must be its public https address when emails or Google sign-in are on',
      });
    }
    if (env.NODE_ENV === 'production' && !env.SESSION_COOKIE_SECURE) {
      ctx.addIssue({
        code: 'custom',
        path: ['SESSION_COOKIE_SECURE'],
        message: 'session cookies must be Secure in production',
      });
    }
    if (
      env.NODE_ENV === 'production' &&
      env.CORS_ALLOWED_ORIGINS?.some((origin) => !origin.startsWith('https://'))
    ) {
      ctx.addIssue({
        code: 'custom',
        path: ['CORS_ALLOWED_ORIGINS'],
        message: 'every origin must use https in production',
      });
    }
  });

/**
 * The HTTP API's CORS + CSRF allowlist. Called by `configureApp` before the server listens, so an
 * API process in production without CORS_ALLOWED_ORIGINS refuses to start (fail closed) instead of
 * trusting the local dev origin. Kept out of `loadEnv` because the worker loads the same config
 * and has no HTTP surface. The error never echoes configured values.
 */
export function httpAllowedOrigins(env: Env): string[] {
  if (env.CORS_ALLOWED_ORIGINS !== undefined) return env.CORS_ALLOWED_ORIGINS;
  if (env.NODE_ENV === 'production') {
    throw new InvalidConfigError(
      ['CORS_ALLOWED_ORIGINS'],
      'CORS_ALLOWED_ORIGINS: is required in production for the HTTP API',
    );
  }
  return [DEV_WEB_ORIGIN];
}

/**
 * The library cursor secret (BIB-21). Called by `configureApp` before the server listens, so an
 * API process in production without CURSOR_SECRET refuses to start (fail closed) instead of
 * sealing cursors with the public development secret. Like `httpAllowedOrigins`, kept out of
 * `loadEnv` because the worker loads the same config and issues no cursors. The error never
 * echoes configured values.
 */
export function cursorSecret(env: Env): Buffer {
  if (env.CURSOR_SECRET !== undefined) return env.CURSOR_SECRET;
  if (env.NODE_ENV === 'production') {
    throw new InvalidConfigError(
      ['CURSOR_SECRET'],
      'CURSOR_SECRET: is required in production for the HTTP API',
    );
  }
  return DEV_CURSOR_SECRET;
}

/**
 * The key two-step sign-in seals its secrets with; null in production without TWO_STEP_KEY, where
 * two-step sign-in is then not offered. Outside production a fixed key stands in.
 */
export function twoStepKey(env: Env): Buffer | null {
  if (env.TWO_STEP_KEY !== undefined) return env.TWO_STEP_KEY;
  return env.NODE_ENV === 'production' ? null : DEV_TWO_STEP_KEY;
}

/**
 * Splits a comma-separated origin list. Each entry must be a bare http(s) origin exactly as a
 * browser sends it in the `Origin` header (`scheme://host[:port]`, lowercase, no path, no
 * trailing slash, no wildcard), otherwise it could never match, or would match too much.
 * Issues never echo the configured values.
 */
function parseOrigins(value: string, ctx: z.RefinementCtx): string[] {
  const origins = value
    .split(',')
    .map((origin) => origin.trim())
    .filter(Boolean);
  if (origins.length === 0) {
    ctx.addIssue({ code: 'custom', message: 'must list at least one origin' });
  }
  for (const origin of origins) {
    if (!isBareHttpOrigin(origin)) {
      ctx.addIssue({
        code: 'custom',
        message: 'each origin must be a bare http(s) origin like https://app.example.com',
      });
      break;
    }
  }
  return origins;
}

function isBareHttpOrigin(value: string): boolean {
  try {
    const url = new URL(value);
    // `*.example.com` is a syntactically valid host to the URL parser; refuse wildcards outright.
    return (
      !value.includes('*') &&
      (url.protocol === 'http:' || url.protocol === 'https:') &&
      url.origin === value
    );
  } catch {
    return false;
  }
}

export type Env = z.infer<typeof envSchema>;

/** Loads the repo-root .env (if present; real env vars win) and validates it. Fails fast on bad config. */
export function loadEnv(source: NodeJS.ProcessEnv = process.env): Env {
  const envFile = resolve(__dirname, '../../../../.env');
  if (source === process.env && existsSync(envFile)) {
    process.loadEnvFile(envFile);
  }
  const parsed = envSchema.safeParse(source);
  if (!parsed.success) {
    const { issues } = parsed.error;
    throw new InvalidConfigError(
      [...new Set(issues.map((i) => i.path.join('.')))],
      issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; '),
    );
  }
  return parsed.data;
}
