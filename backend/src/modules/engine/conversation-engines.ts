import { Injectable } from '@nestjs/common';
import { GptMakerEngine } from './gptmaker.engine';
import { InternalEngine } from './internal.engine';
import type { ConversationEngine, EngineInput, EngineReply } from './engine.types';

/** Escolhe o motor pelo `engine` do alvo e responde (spec internal-engine, design D1 e D2). */
@Injectable()
export class ConversationEngines {
  constructor(
    private readonly gptmaker: GptMakerEngine,
    private readonly internal: InternalEngine,
  ) {}

  of(engine: EngineInput['engine']): ConversationEngine {
    return engine === 'internal' ? this.internal : this.gptmaker;
  }

  reply(input: EngineInput): Promise<EngineReply | null> {
    return this.of(input.engine).reply(input);
  }
}
