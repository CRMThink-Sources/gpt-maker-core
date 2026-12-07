import { Global, Module } from '@nestjs/common';
import { CrmToolsModule } from '../crm-tools';
import { ENGINE_TOOLBOX } from '../engine';
import { IntentionsModule } from '../intentions';
import { EngineToolboxService } from './engine-toolbox.service';

/**
 * Fornece as ferramentas do motor interno (spec agent-engine-tools, design D1 de
 * `motor-intencoes-crm`). É `@Global()` e o `EngineModule` não o importa: `channel` importa
 * `engine` e `intentions` importa `channel`, então o `engine` não pode depender de `intentions`
 * nem de `crm-tools` sem ciclo. O `InternalEngine` resolve `ENGINE_TOOLBOX` pelo contêiner.
 */
@Global()
@Module({
  imports: [IntentionsModule, CrmToolsModule],
  providers: [EngineToolboxService, { provide: ENGINE_TOOLBOX, useExisting: EngineToolboxService }],
  exports: [ENGINE_TOOLBOX],
})
export class EngineToolsModule {}
