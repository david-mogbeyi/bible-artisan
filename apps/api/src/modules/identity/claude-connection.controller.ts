import { Controller, Delete, Get, Header, HttpCode, Inject, Post } from '@nestjs/common';
import type {
  ClaudeConnection as ClaudeConnectionDto,
  ConnectClaudeResponse,
} from '@bible-artisan/contracts';
import { ENV } from '../../config/config.module';
import type { Env } from '../../config/env';
import { ClaudeConnectionService } from './claude-connection.service';
import { CurrentUserId } from './current-user.decorator';

/** `/v1/me/claude`: connects a chat with Claude to the signed-in account (ADR 0003). */
@Controller('me/claude')
export class ClaudeConnectionController {
  constructor(
    private readonly connections: ClaudeConnectionService,
    @Inject(ENV) private readonly env: Env,
  ) {}

  @Get()
  @Header('Cache-Control', 'no-store')
  async get(@CurrentUserId() userId: string): Promise<ClaudeConnectionDto> {
    const connection = await this.connections.find(userId);
    return {
      connected: connection !== null,
      connectedAt: connection?.connectedAt.toISOString() ?? null,
      lastUsedAt: connection?.lastUsedAt?.toISOString() ?? null,
    };
  }

  @Post()
  @Header('Cache-Control', 'no-store')
  async connect(@CurrentUserId() userId: string): Promise<ConnectClaudeResponse> {
    const { key, connectedAt } = await this.connections.connect(userId);
    return {
      key,
      url: `${this.env.API_PUBLIC_URL}/v1/mcp`,
      connectedAt: connectedAt.toISOString(),
    };
  }

  @Delete()
  @HttpCode(204)
  async disconnect(@CurrentUserId() userId: string): Promise<void> {
    await this.connections.disconnect(userId);
  }
}
