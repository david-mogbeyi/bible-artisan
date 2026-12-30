import { Module } from '@nestjs/common';
import { MutationModule } from '../../../common/mutation/mutation.module';
import { AiModule } from '../../ai/ai.module';
import { BibleContentModule } from '../../bible-content/bible-content.module';
import { GraphModule } from '../../graph/graph.module';
import { NotesModule } from '../../notes/notes.module';
import { PublishingModule } from '../../publishing/publishing.module';
import { StudyModule } from '../study.module';
import { StudiesController } from './studies.controller';
import { StudiesService } from './studies.service';

/**
 * The Study context's HTTP routes (BIB-19). Separate from `StudyModule` because they run
 * mutations: `MutationModule` imports `StudyModule`, so `StudyModule` cannot import it back.
 * Library search over note text goes through Notes' exported `NotesSearchService` (BIB-23).
 * No cycle: `NotesModule` imports `StudyModule` (services only), never this module. Trashing a
 * study cancels its AI jobs through AI's exported `AiJobsService` (AiModule never imports this).
 * and unpublishes it through Publishing's `PublicationService`.
 * Duplicating a study copies what Graph, Notes and AI own through their exported services.
 * Exports `StudiesService` for `McpModule`: the user's own Claude starts a study as the route does.
 */
@Module({
  imports: [
    MutationModule,
    StudyModule,
    BibleContentModule,
    GraphModule,
    NotesModule,
    AiModule,
    PublishingModule,
  ],
  controllers: [StudiesController],
  providers: [StudiesService],
  exports: [StudiesService],
})
export class StudyHttpModule {}
