import { Module } from '@nestjs/common';
import { AiModule } from '../ai/ai.module';
import { BibleContentModule } from '../bible-content/bible-content.module';
import { ExportsModule } from '../exports/exports.module';
import { StudyModule } from '../study/study.module';
import { ClaudeToolsService } from './claude-tools.service';
import { McpController } from './mcp.controller';

/**
 * Where the user's own Claude reaches their studies (ADR 0003), over MCP. Owns no table: it reads
 * through the other contexts' services, and adds nodes and links through the AI module's
 * `ClaudeAdditionsService`.
 */
@Module({
  imports: [StudyModule, BibleContentModule, ExportsModule, AiModule],
  controllers: [McpController],
  providers: [ClaudeToolsService],
})
export class McpModule {}
