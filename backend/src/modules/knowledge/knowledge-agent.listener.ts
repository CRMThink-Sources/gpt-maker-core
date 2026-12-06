import { Injectable, OnModuleInit } from '@nestjs/common';
import { type AgentChange, type AgentChangeListener, AgentEvents } from '../agents';
import { KnowledgeService } from './knowledge.service';

/**
 * Troca de modelo entre motores (spec internal-engine, "Trocar o modelo entre motores"): quando o
 * agente passa para o motor interno, os textos que já tinha passam a ser indexados. A varredura do
 * worker faria o mesmo em até um minuto; aqui só se adianta, sem esperar.
 */
@Injectable()
export class KnowledgeAgentListener implements AgentChangeListener, OnModuleInit {
  readonly name = 'knowledge';

  constructor(
    private readonly events: AgentEvents,
    private readonly knowledge: KnowledgeService,
  ) {}

  onModuleInit(): void {
    this.events.register(this);
  }

  async onAgentChanged(change: AgentChange): Promise<void> {
    if (change.kind !== 'engine-changed') return;
    await this.knowledge.requestIndexForAgent(change.tenantId, change.agentId);
  }
}
