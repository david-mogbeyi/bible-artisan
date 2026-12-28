import type { OutsideService } from '@bible-artisan/contracts';
import type { Env } from '../config/env';

type ServiceSettings = Pick<
  Env,
  | 'OTP_PROVIDER'
  | 'EMAIL_PROVIDER'
  | 'GOOGLE_CLIENT_ID'
  | 'AI_PROVIDER'
  | 'AI_PROVIDER_TERMS_APPROVED'
>;

/**
 * The companies this server may send something about a user to. A new one must be added here, to
 * the contract and to the About and privacy page, in the change that starts using it.
 */
export function outsideServices(env: ServiceSettings): OutsideService[] {
  const services: OutsideService[] = [];
  if (env.OTP_PROVIDER === 'stytch') services.push('stytch');
  if (env.EMAIL_PROVIDER === 'resend') services.push('resend');
  if (env.GOOGLE_CLIENT_ID) services.push('google');
  // As in `providerFromEnv`: without approved terms nothing is sent.
  if (env.AI_PROVIDER === 'anthropic' && env.AI_PROVIDER_TERMS_APPROVED) services.push('anthropic');
  return services;
}
