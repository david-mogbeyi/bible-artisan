import { Controller, Get, Ip, Param, Res } from '@nestjs/common';
import type { PublishedStudy } from '@bible-artisan/contracts';
import { Public } from '../identity/public.decorator';
import { PublicRateLimit } from './public-rate-limit';
import { PublicationService } from './publication.service';

interface HeaderResponse {
  setHeader(name: string, value: string): void;
}

/**
 * A published study for anyone with its link (ADR 0004). Takes no session and reads none, so a
 * signed-in reader gets exactly what a stranger does.
 */
@Public()
@Controller('public/studies')
export class PublicStudyController {
  constructor(
    private readonly publications: PublicationService,
    private readonly rateLimit: PublicRateLimit,
  ) {}

  @Get(':publicId')
  read(
    @Param('publicId') publicId: string,
    @Ip() address: string,
    @Res({ passthrough: true }) res: HeaderResponse,
  ): Promise<PublishedStudy> {
    // Set before anything can fail, so a refusal isn't cached either: unpublishing works at once.
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Robots-Tag', 'noindex, nofollow');
    this.rateLimit.count(address);
    return this.publications.readPublic(publicId);
  }
}
