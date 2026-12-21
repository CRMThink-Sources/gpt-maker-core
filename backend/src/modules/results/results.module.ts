import { Module } from '@nestjs/common';
import { TenancyModule } from '../tenancy';
import { ResultsController } from './results.controller';
import { ResultsRepository } from './results.repository';
import { ResultsService } from './results.service';

/** Painel de resultados do agente (spec agent-results-panel): só leitura e agregados. */
@Module({
  imports: [TenancyModule],
  controllers: [ResultsController],
  providers: [ResultsRepository, ResultsService],
})
export class ResultsModule {}
