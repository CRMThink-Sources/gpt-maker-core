// API pública do módulo: outros módulos só importam daqui.
export { AgentMcpModule } from './agent-mcp.module';
export {
  McpRuntimeService,
  type McpOffer,
  type McpRunOutcome,
  type McpRunResult,
} from './mcp-runtime.service';
