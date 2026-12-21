import { TenancyModule } from './tenancy';
import { BitrixModule } from './bitrix';
import { GptMakerModule } from './gptmaker';
import { ModelsModule } from './models';
import { SemanticModule } from './semantic';
import { AgentsModule } from './agents';
import { KnowledgeModule } from './knowledge';
import { TrainingModule } from './training';
import { IntentionsModule } from './intentions';
import { AgentMcpModule } from './agent-mcp';
import { AgentTestModule } from './agent-test';
import { CrmToolsModule } from './crm-tools';
import { AgentFunctionsModule } from './agent-functions';
import { FunctionReviewModule } from './function-review';
import { ChannelModule } from './channel';
import { TriggersModule } from './triggers';
import { NotificationsModule } from './notifications';
import { BillingModule } from './billing';
import { PaymentsModule } from './payments';
import { ReconciliationModule } from './reconciliation';
import { BackofficeModule } from './backoffice';
import { HelpSkillModule } from './help-skill';
import { EngineToolsModule } from './engine-tools';
import { ChatsModule } from './chats';
import { ResponseAnalysisModule } from './response-analysis';
import { KnowledgeGapsModule } from './knowledge-gaps';
import { ResultsModule } from './results';

/** Módulos de domínio, carregados pelos dois papéis. */
export const DOMAIN_MODULES = [
  TenancyModule,
  BitrixModule,
  GptMakerModule,
  ModelsModule,
  SemanticModule,
  AgentsModule,
  KnowledgeModule,
  TrainingModule,
  IntentionsModule,
  AgentMcpModule,
  AgentTestModule,
  CrmToolsModule,
  AgentFunctionsModule,
  FunctionReviewModule,
  ChannelModule,
  TriggersModule,
  NotificationsModule,
  BillingModule,
  PaymentsModule,
  ReconciliationModule,
  BackofficeModule,
  HelpSkillModule,
  EngineToolsModule,
  ChatsModule,
  ResponseAnalysisModule,
  KnowledgeGapsModule,
  ResultsModule,
];
