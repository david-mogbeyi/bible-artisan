import { Module } from '@nestjs/common';
import { MutationModule } from '../../common/mutation/mutation.module';
import { BibleContentModule } from '../bible-content/bible-content.module';
import { GraphModule } from '../graph/graph.module';
import { IdentityModule } from '../identity/identity.module';
import { NotesModule } from '../notes/notes.module';
import { StudyModule } from '../study/study.module';
import { ThreadModule } from '../thread/thread.module';
import { PublicRateLimit } from './public-rate-limit';
import { PublicStudyController } from './public-study.controller';
import { PublicationController } from './publication.controller';
import { PublicationService } from './publication.service';

/**
 * Publishing bounded context (ADR 0004). Owns `study_publication`: a study's sharing choices and
 * its fixed public copy, which is built from what the other contexts' read services return and
 * served by the app's one route that reads study content without a session. Exports
 * `PublicationService` so that trashing a study (`StudyHttpModule`) unpublishes it.
 */
@Module({
  imports: [
    MutationModule,
    StudyModule,
    GraphModule,
    ThreadModule,
    NotesModule,
    BibleContentModule,
    IdentityModule,
  ],
  controllers: [PublicationController, PublicStudyController],
  providers: [PublicationService, PublicRateLimit],
  exports: [PublicationService],
})
export class PublishingModule {}
