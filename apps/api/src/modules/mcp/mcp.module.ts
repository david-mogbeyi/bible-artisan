import { Module } from '@nestjs/common';
import { AiModule } from '../ai/ai.module';
import { BibleContentModule } from '../bible-content/bible-content.module';
import { ExportsModule } from '../exports/exports.module';
import { StudyHttpModule } from '../study/http/study-http.module';
import { StudyModule } from '../study/study.module';
import { ClaudeToolsService } from './claude-tools.service';
import { McpController } from './mcp.controller';

/**
 * Where the user's own Claude reaches their studies (ADR 0003), over MCP. Owns no table: it reads
 * through the other contexts' services, adds nodes and links through the AI module's
 * `ClaudeAdditionsService`, and starts studies through the Study context's `StudiesService`.
 */
@Module({
  imports: [StudyModule, StudyHttpModule, BibleContentModule, ExportsModule, AiModule],
  controllers: [McpController],
  providers: [ClaudeToolsService],
})
export class McpModule {}
