import { Controller, Get, Inject } from '@nestjs/common';
import type { AboutResponse } from '@bible-artisan/contracts';
import { ENV } from '../config/config.module';
import type { Env } from '../config/env';
import { PassageService } from '../modules/bible-content/passage/passage.service';
import { Public } from '../modules/identity/public.decorator';
import { outsideServices } from './outside-services';

/** What the About and privacy page tells anyone, signed in or not. No user data. */
@Controller('about')
export class AboutController {
  constructor(
    @Inject(ENV) private readonly env: Env,
    private readonly passages: PassageService,
  ) {}

  @Public()
  @Get()
  async about(): Promise<AboutResponse> {
    const { translations } = await this.passages.translations();
    return {
      supportEmail: this.env.SUPPORT_EMAIL ?? null,
      services: outsideServices(this.env),
      translations: translations.map(({ id, name, abbreviation, attribution, noticeUrl }) => ({
        id,
        name,
        abbreviation,
        attribution,
        noticeUrl,
      })),
    };
  }
}
