import { Global, Module } from '@nestjs/common';
import { AgentMcpModule } from '../agent-mcp';
import { CrmToolsModule } from '../crm-tools';
import { ENGINE_TOOLBOX } from '../engine';
import { IntentionsModule } from '../intentions';
import { EngineToolboxService } from './engine-toolbox.service';
import { ToolCallRetentionJob } from './tool-call-retention.job';
import { ToolCallRepository } from './tool-call.repository';

/**
 * Fornece as ferramentas do motor interno (spec agent-engine-tools, design D1 de
 * `motor-intencoes-crm`). É `@Global()` e o `EngineModule` não o importa: `channel` importa
 * `engine` e `intentions` importa `channel`, então o `engine` não pode depender de `intentions`
 * nem de `crm-tools` sem ciclo. O `InternalEngine` resolve `ENGINE_TOOLBOX` pelo contêiner.
 */
@Global()
@Module({
  imports: [IntentionsModule, CrmToolsModule, AgentMcpModule],
  providers: [
    EngineToolboxService,
    ToolCallRepository,
    ToolCallRetentionJob,
    { provide: ENGINE_TOOLBOX, useExisting: EngineToolboxService },
  ],
  exports: [ENGINE_TOOLBOX, ToolCallRepository],
})
export class EngineToolsModule {}
