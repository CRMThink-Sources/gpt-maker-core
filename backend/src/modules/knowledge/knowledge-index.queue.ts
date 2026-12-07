import { safeError } from './safe-error';
import { AmqpConnection } from '@golevelup/nestjs-rabbitmq';
import { Injectable, Logger } from '@nestjs/common';
import { QUEUES } from '../../shared/messaging/topology';

/** Aviso para indexar um treinamento: só ids, nunca o texto. O estado fica no banco. */
export interface KnowledgeIndexMessage {
  tenantId: string;
  trainingId: string;
}

/** Publica pedidos de indexação (pela exchange padrão, como as publicações da função). */
@Injectable()
export class KnowledgeIndexQueue {
  private readonly logger = new Logger(KnowledgeIndexQueue.name);

  constructor(private readonly amqp: AmqpConnection) {}

  /**
   * Falha ao publicar não perde nada: o treinamento já está em processamento no banco e a
   * varredura do worker o retoma.
   */
  async enqueue(tenantId: string, trainingId: string): Promise<void> {
    const message: KnowledgeIndexMessage = { tenantId, trainingId };
    try {
      await this.amqp.publish('', QUEUES.knowledgeIndex, message, { persistent: true });
    } catch (error) {
      this.logger.warn(
        { trainingId, err: safeError(error) },
        'indexação não enfileirada; a varredura retoma',
      );
    }
  }
}
