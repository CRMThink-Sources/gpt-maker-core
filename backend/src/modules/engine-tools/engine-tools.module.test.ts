import { Global, Inject, Injectable, Module } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { describe, expect, it } from 'vitest';
import { ENV } from '../../config/config.module';
import { DB } from '../../shared/database/database.module';
import { REDIS } from '../../shared/redis/redis.module';
import { AgentMcpModule, McpRuntimeService } from '../agent-mcp';
import { CrmToolsModule, CrmToolsService } from '../crm-tools';
import { ENGINE_TOOLBOX, noTools, type EngineToolbox } from '../engine';
import { ApiIntentionCaller, IntentionRunner, IntentionsModule } from '../intentions';
import { EngineToolboxService } from './engine-toolbox.service';
import { EngineToolsModule } from './engine-tools.module';

@Injectable()
class Consumer {
  constructor(@Inject(ENGINE_TOOLBOX) readonly toolbox: EngineToolbox) {}
}

/** Não importa `EngineToolsModule`, como o `EngineModule`: só enxerga o provedor por ser global. */
@Module({ providers: [Consumer] })
class OtherModule {}

@Global()
@Module({
  providers: [
    { provide: DB, useValue: {} },
    { provide: ENV, useValue: { ENGINE_TOOL_CALL_RETENTION_DAYS: 30 } },
    { provide: REDIS, useValue: {} },
  ],
  exports: [DB, ENV, REDIS],
})
class FakeDatabaseModule {}

@Module({
  providers: [
    { provide: IntentionRunner, useValue: {} },
    { provide: ApiIntentionCaller, useValue: {} },
  ],
  exports: [IntentionRunner, ApiIntentionCaller],
})
class FakeIntentionsModule {}

@Module({
  providers: [{ provide: CrmToolsService, useValue: {} }],
  exports: [CrmToolsService],
})
class FakeCrmToolsModule {}

@Module({
  providers: [{ provide: McpRuntimeService, useValue: {} }],
  exports: [McpRuntimeService],
})
class FakeAgentMcpModule {}

describe('EngineToolsModule', () => {
  it('entrega o ENGINE_TOOLBOX real a um módulo que não o importa', async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [FakeDatabaseModule, EngineToolsModule, OtherModule],
    })
      .overrideModule(IntentionsModule)
      .useModule(FakeIntentionsModule)
      .overrideModule(CrmToolsModule)
      .useModule(FakeCrmToolsModule)
      .overrideModule(AgentMcpModule)
      .useModule(FakeAgentMcpModule)
      .compile();

    expect(moduleRef.get(Consumer).toolbox).toBeInstanceOf(EngineToolboxService);
  });

  it('o provedor padrão do motor segue sem ferramentas', async () => {
    const input = { tenantId: 't', agentId: 'a' } as Parameters<EngineToolbox['definitions']>[0];
    expect(await noTools.definitions(input)).toEqual([]);
  });
});
