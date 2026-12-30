import type { IncomingMessage, ServerResponse } from 'node:http';
import { All, Controller, Req, Res } from '@nestjs/common';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { CurrentUserId } from '../identity/current-user.decorator';
import { ForClaude } from '../identity/public.decorator';
import { correlationIdOf } from '../observability/correlation';
import { ClaudeToolsService } from './claude-tools.service';

/**
 * `/v1/mcp`: MCP over Streamable HTTP, for the account whose key the request carries. Stateless:
 * each request gets its own server and transport, so any API process can answer any call.
 */
@ForClaude()
@Controller('mcp')
export class McpController {
  constructor(private readonly tools: ClaudeToolsService) {}

  @All()
  async handle(
    @CurrentUserId() ownerId: string,
    @Req() request: IncomingMessage & { body?: unknown },
    @Res() response: ServerResponse,
  ): Promise<void> {
    response.setHeader('Cache-Control', 'no-store');
    if (request.method !== 'POST') {
      // Nothing is pushed to Claude and no session is kept, so there is no stream to open (GET)
      // and nothing to end (DELETE): the protocol's answer to both is 405.
      response.writeHead(405, { Allow: 'POST' }).end();
      return;
    }
    const server = this.tools.serverFor(ownerId, correlationIdOf(request));
    const transport = new StreamableHTTPServerTransport({
      sessionIdGenerator: undefined,
      enableJsonResponse: true,
    });
    response.once('close', () => void server.close());
    await server.connect(transport);
    // Nest has parsed the body. `auth` on the request is ours, not the SDK's token record.
    await transport.handleRequest(request, response, request.body);
  }
}
