import { Module } from '@nestjs/common';
import { EngineModule } from '../engine';
import { TenancyModule } from '../tenancy';
import { ChatsController } from './chats.controller';
import { ChatsRepository } from './chats.repository';
import { ChatsService } from './chats.service';

/** Conversas do agente de motor interno e o rastro de cada resposta (specs agent-chats e agent-response-trace). */
@Module({
  imports: [TenancyModule, EngineModule],
  controllers: [ChatsController],
  providers: [ChatsRepository, ChatsService],
  exports: [ChatsService],
})
export class ChatsModule {}
