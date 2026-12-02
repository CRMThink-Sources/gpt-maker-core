import { Module } from '@nestjs/common';
import { AgentsModule } from '../agents';
import { GptMakerModule } from '../gptmaker';
import { TenancyModule } from '../tenancy';
import { AgentMcpController } from './agent-mcp.controller';
import { AgentMcpRepository } from './agent-mcp.repository';
import { AgentMcpService } from './agent-mcp.service';

@Module({
  imports: [TenancyModule, AgentsModule, GptMakerModule],
  controllers: [AgentMcpController],
  providers: [AgentMcpService, AgentMcpRepository],
})
export class AgentMcpModule {}
