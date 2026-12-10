import { Module } from '@nestjs/common';
import { AgentsModule } from '../agents';
import { GptMakerModule } from '../gptmaker';
import { TenancyModule } from '../tenancy';
import { AgentMcpOAuthRepository } from './agent-mcp-oauth.repository';
import { AgentMcpController } from './agent-mcp.controller';
import { AgentMcpRepository } from './agent-mcp.repository';
import { AgentMcpService } from './agent-mcp.service';
import { LocalMcpConnections } from './local-mcp-connections';
import { McpClientService } from './mcp-client.service';
import { McpOAuthCleanupJob } from './mcp-oauth-cleanup.job';
import { McpOAuthController } from './mcp-oauth.controller';
import { McpOAuthService } from './mcp-oauth.service';
import { McpRuntimeService } from './mcp-runtime.service';

@Module({
  imports: [TenancyModule, AgentsModule, GptMakerModule],
  controllers: [AgentMcpController, McpOAuthController],
  providers: [
    AgentMcpService,
    AgentMcpRepository,
    LocalMcpConnections,
    McpClientService,
    McpRuntimeService,
    McpOAuthService,
    AgentMcpOAuthRepository,
    McpOAuthCleanupJob,
  ],
  exports: [McpRuntimeService],
})
export class AgentMcpModule {}
