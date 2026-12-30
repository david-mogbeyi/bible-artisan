import { Controller, Delete, Get, Header, Param, Post, Put } from '@nestjs/common';
import type { PublicationPreview, PublicationResponse } from '@bible-artisan/contracts';
import { MutationRequest, type MutationRequestInfo } from '../../common/mutation/mutation-request';
import { MutationResult } from '../../common/mutation/mutation.service';
import { ParseResourceIdPipe } from '../../common/validation/resource-id';
import { CurrentUserId } from '../identity/current-user.decorator';
import { PublicationService } from './publication.service';

/** The author's side of publishing a study (ADR 0004). The owner is always the session's. */
@Controller('studies/:studyId/publication')
export class PublicationController {
  constructor(private readonly publications: PublicationService) {}

  @Get()
  @Header('Cache-Control', 'no-store')
  get(
    @CurrentUserId() ownerId: string,
    @Param('studyId', ParseResourceIdPipe) studyId: string,
  ): Promise<PublicationResponse> {
    return this.publications.get(ownerId, studyId);
  }

  @Get('preview')
  @Header('Cache-Control', 'no-store')
  preview(
    @CurrentUserId() ownerId: string,
    @Param('studyId', ParseResourceIdPipe) studyId: string,
  ): Promise<PublicationPreview> {
    return this.publications.preview(ownerId, studyId);
  }

  @Put()
  save(
    @CurrentUserId() ownerId: string,
    @Param('studyId', ParseResourceIdPipe) studyId: string,
    @MutationRequest() mutation: MutationRequestInfo,
  ): Promise<MutationResult> {
    return this.publications.save(ownerId, studyId, mutation);
  }

  @Post()
  publish(
    @CurrentUserId() ownerId: string,
    @Param('studyId', ParseResourceIdPipe) studyId: string,
    @MutationRequest() mutation: MutationRequestInfo,
  ): Promise<MutationResult> {
    return this.publications.publish(ownerId, studyId, mutation);
  }

  @Delete()
  unpublish(
    @CurrentUserId() ownerId: string,
    @Param('studyId', ParseResourceIdPipe) studyId: string,
    @MutationRequest() mutation: MutationRequestInfo,
  ): Promise<MutationResult> {
    return this.publications.unpublish(ownerId, studyId, mutation);
  }
}
