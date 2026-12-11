import { Module } from '@nestjs/common';
import { BillingModule } from '../billing';
import { ChatsModule } from '../chats';
import { ModelsModule } from '../models';
import { TenancyModule } from '../tenancy';
import { ResponseAnalysisController } from './response-analysis.controller';
import { ResponseAnalysisRepository } from './response-analysis.repository';
import { ResponseAnalysisService } from './response-analysis.service';

/** Análise por IA de uma resposta do agente de motor interno (spec agent-response-analysis). */
@Module({
  imports: [BillingModule, ChatsModule, ModelsModule, TenancyModule],
  controllers: [ResponseAnalysisController],
  providers: [ResponseAnalysisRepository, ResponseAnalysisService],
  exports: [ResponseAnalysisService],
})
export class ResponseAnalysisModule {}
