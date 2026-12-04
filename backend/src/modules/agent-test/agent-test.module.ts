import { Module } from '@nestjs/common';
import { BillingModule } from '../billing';
import { EngineModule } from '../engine';
import { GptMakerModule } from '../gptmaker';
import { TenancyModule } from '../tenancy';
import { AgentTestService } from './agent-test.service';
import { AgentTestsController } from './agent-tests.controller';
import { TestConversations } from './test-conversations';

@Module({
  imports: [TenancyModule, GptMakerModule, EngineModule, BillingModule],
  controllers: [AgentTestsController],
  providers: [AgentTestService, TestConversations],
  exports: [TestConversations],
})
export class AgentTestModule {}
