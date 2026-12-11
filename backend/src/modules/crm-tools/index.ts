// API pública do módulo: outros módulos só importam daqui.
export { CrmAccessService } from './crm-access.service';
export { CrmToolsModule } from './crm-tools.module';
export { type CrmGuidanceChange, CrmGuidanceService } from './crm-guidance.service';
export {
  type CallerLookup,
  CrmToolsService,
  DEAL_SITUATIONS,
  type DealSituation,
  type ToolResult,
} from './crm-tools.service';
