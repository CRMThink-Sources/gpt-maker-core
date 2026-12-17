import { Injectable } from '@nestjs/common';
import type { HandoffNoteJob } from './handoff-notes';

/**
 * Onde a nota é publicada no Bitrix24. O método depende do teste com um contato externo no staging
 * (design resumo-na-transferencia D6, tarefa 1.1): até lá não há local comprovadamente seguro, e
 * sem local seguro nada é publicado (spec agent-handoff-note: visível só para a equipe).
 */
@Injectable()
export class HandoffNotePublisher {
  async publish(_job: HandoffNoteJob, _text: string): Promise<boolean> {
    return false;
  }
}
