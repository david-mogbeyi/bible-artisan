import { Module } from '@nestjs/common';
import { AboutModule } from './about/about.module';
import { ConfigModule } from './config/config.module';
import { DatabaseModule } from './database/database.module';
import { HealthModule } from './health/health.module';
import { AiModule } from './modules/ai/ai.module';
import { BibleContentModule } from './modules/bible-content/bible-content.module';
import { ExportsModule } from './modules/exports/exports.module';
import { GraphModule } from './modules/graph/graph.module';
import { IdentityModule } from './modules/identity/identity.module';
import { McpModule } from './modules/mcp/mcp.module';
import { NotesModule } from './modules/notes/notes.module';
import { ObservabilityModule } from './modules/observability/observability.module';
import { PublishingModule } from './modules/publishing/publishing.module';
import { StudyHttpModule } from './modules/study/http/study-http.module';
import { StudyModule } from './modules/study/study.module';
import { ThreadHttpModule } from './modules/thread/http/thread-http.module';
import { ThreadModule } from './modules/thread/thread.module';
import { OpenapiModule } from './openapi/openapi.module';

@Module({
  imports: [
    ConfigModule,
    DatabaseModule,
    HealthModule,
    OpenapiModule,
    AboutModule,
    IdentityModule,
    StudyModule,
    StudyHttpModule,
    BibleContentModule,
    GraphModule,
    ThreadModule,
    ThreadHttpModule,
    NotesModule,
    AiModule,
    ExportsModule,
    PublishingModule,
    McpModule,
    ObservabilityModule,
  ],
})
export class AppModule {}
