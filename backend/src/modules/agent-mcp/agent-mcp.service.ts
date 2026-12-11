import { hasGptmakerId } from '../../shared/http/agent-mirror';
import {
  HttpStatus,
  Inject,
  Injectable,
  Logger,
  Optional,
  type OnModuleInit,
} from '@nestjs/common';
import {
  type McpConnectionInput,
  mcpConnectionInputSchemaFor,
  type McpConnectionView,
  type McpToolView,
} from '@gptmaker/contracts';
import { eq } from 'drizzle-orm';
import { ZodValidationException } from 'nestjs-zod';
import { type Database, DB } from '../../shared/database/database.module';
import { aiModel } from '../../shared/database/schema/index';
import { engineOf } from '../models';
import { ENV } from '../../config/config.module';
import type { Env } from '../../config/env';
import { DomainError } from '../../shared/http/api-exception.filter';
import {
  type AgentChange,
  type AgentChangeListener,
  AgentEvents,
  AgentRepository,
} from '../agents';
import { GptMakerClient, GptMakerError, type GptMakerMcpTool } from '../gptmaker';
import { AgentMcpRepository, type McpConnectionRow } from './agent-mcp.repository';
import { LocalMcpConnections } from './local-mcp-connections';
import { type Headers, headersOf, notFound, resolveHeaders, toView } from './mcp-view';

const LOST = 'A conexão não foi encontrada; remova e crie de novo';

/**
 * Mensagem ao usuário a partir do erro do GPTMaker. Só a categoria: o corpo da resposta e a
 * mensagem original podem repetir URL e cabeçalhos, então nunca vão para log, erro ou banco.
 */
function reasonOf(error: unknown): { status: HttpStatus; reason: string } {
  if (error instanceof GptMakerError) {
    switch (error.kind) {
      case 'VALIDATION':
        return {
          status: HttpStatus.UNPROCESSABLE_ENTITY,
          reason:
            'Não foi possível conectar ao servidor MCP; confira a URL, o tipo de conexão e os cabeçalhos',
        };
      case 'NOT_FOUND':
        return { status: HttpStatus.CONFLICT, reason: LOST };
      case 'UNAVAILABLE':
      case 'RATE_LIMITED':
        return {
          status: HttpStatus.SERVICE_UNAVAILABLE,
          reason:
            'Não foi possível conectar ao servidor MCP agora; confira se a URL está acessível pela internet e tente novamente em instantes',
        };
      default:
        return {
          status: HttpStatus.BAD_GATEWAY,
          reason: 'Não foi possível concluir a operação com o servidor MCP',
        };
    }
  }
  return { status: HttpStatus.BAD_GATEWAY, reason: 'Não foi possível concluir a operação' };
}

function failure(error: unknown): DomainError {
  const { status, reason } = reasonOf(error);
  return new DomainError('MCP_CONNECTION_FAILED', reason, status);
}

const isNotFound = (error: unknown) => error instanceof GptMakerError && error.kind === 'NOT_FOUND';

const toolName = (tool: GptMakerMcpTool) => tool.name ?? tool.id;

/** Conexões MCP do agente (spec agent-mcp-connections, design D1-D9). */
@Injectable()
export class AgentMcpService implements AgentChangeListener, OnModuleInit {
  readonly name = 'agent-mcp';
  private readonly logger = new Logger(AgentMcpService.name);

  constructor(
    private readonly agents: AgentRepository,
    private readonly connections: AgentMcpRepository,
    private readonly gptmaker: GptMakerClient,
    private readonly agentEvents: AgentEvents,
    @Inject(ENV) private readonly env: Env,
    /** Agente de motor interno (sem espelho no GPTMaker): conexão local (design D1). */
    @Optional() private readonly local?: LocalMcpConnections,
    @Optional() @Inject(DB) private readonly db?: Database,
  ) {}

  /**
   * Motor interno pelo modelo, o mesmo critério do `ConversationEngines`: o agente que trocou de
   * modelo mantém o espelho no GPTMaker (`gptmakerAgentId` preenchido) e mesmo assim conversa pelo
   * motor interno, então só o id não decide o ramo.
   */
  private async isInternal(agent: { modelId?: string | null }): Promise<boolean> {
    if (!this.db || !agent.modelId) return false;
    const [model] = await this.db
      .select({ provider: aiModel.provider })
      .from(aiModel)
      .where(eq(aiModel.id, agent.modelId));
    return model ? engineOf(model) === 'internal' : false;
  }

  onModuleInit(): void {
    this.agentEvents.register(this);
  }

  async onAgentChanged(change: AgentChange): Promise<void> {
    if (change.kind === 'removed')
      await this.connections.deleteByAgent(change.tenantId, change.agentId);
  }

  async list(tenantId: string, agentId: string): Promise<McpConnectionView[]> {
    await this.agents.getById(tenantId, agentId);
    return (await this.connections.list(tenantId, agentId)).map((row) => toView(row));
  }

  async create(
    tenantId: string,
    agentId: string,
    raw: unknown,
    origin?: string | null,
  ): Promise<McpConnectionView> {
    const agent = await this.agents.getById(tenantId, agentId);
    const parsed = this.parse(raw);
    // Sem espelho no GPTMaker: o ThinkFlow conecta e invoca (spec engine-mcp-connections).
    if (!hasGptmakerId(agent) || (await this.isInternal(agent)))
      return this.localOrFail().create(tenantId, agentId, parsed, origin);
    const owner = agent;
    const input = forGptmaker(parsed);
    const headers = resolveHeaders(input, {});
    const row = await this.connections.insert(tenantId, agentId, {
      name: input.name,
      description: input.description,
      url: input.url,
      urlType: input.urlType,
      authType: input.authType,
      headersEncrypted: JSON.stringify(headers),
      disabledTools: [],
      status: 'ERROR',
      lastError: 'Conectando ao servidor MCP',
      gptmakerMcpId: null,
    });
    let mcpId: string | null = null;
    try {
      mcpId = await this.connect(owner.gptmakerAgentId, input, headers);
      await this.connections.update(tenantId, agentId, row.id, { gptmakerMcpId: mcpId });
      await this.applyTools(mcpId, []);
    } catch (error) {
      if (mcpId) await this.dropRemote(mcpId);
      // Sem conexão parcial: o que não conectou não fica salvo.
      // Falha ao limpar não mascara o erro original; a linha em `error` pode ser removida pelo usuário.
      await this.connections.delete(tenantId, agentId, row.id).catch(() => undefined);
      this.logger.warn({ agentId, ...this.diagnosticOf(error) }, 'conexão MCP não criada');
      throw failure(error);
    }
    const saved = await this.connections.update(tenantId, agentId, row.id, {
      status: 'CONNECTED',
      lastError: null,
    });
    return toView(saved ?? row);
  }

  /** Sem `PUT` no GPTMaker: cria a nova, troca e só então remove a antiga (design D4). */
  async update(
    tenantId: string,
    agentId: string,
    id: string,
    raw: unknown,
    origin?: string | null,
  ): Promise<McpConnectionView> {
    const agent = await this.agents.getById(tenantId, agentId);
    if (!hasGptmakerId(agent) || (await this.isInternal(agent))) {
      return this.localOrFail().update(tenantId, agentId, id, this.parse(raw), origin);
    }
    const owner = agent;
    const row = await this.connections.find(tenantId, agentId, id);
    if (!row) throw notFound();
    const input = forGptmaker(this.parse(raw));
    const headers = resolveHeaders(input, headersOf(row));
    let newId: string | null = null;
    let saved: McpConnectionRow | undefined;
    try {
      newId = await this.connect(owner.gptmakerAgentId, input, headers);
      await this.applyTools(newId, row.disabledTools);
      // A troca local entra no try: se o banco falhar, a conexão nova não fica órfã.
      saved = await this.connections.update(tenantId, agentId, id, {
        name: input.name,
        description: input.description,
        url: input.url,
        urlType: input.urlType,
        authType: input.authType,
        headersEncrypted: JSON.stringify(headers),
        gptmakerMcpId: newId,
        status: 'CONNECTED',
        lastError: null,
      });
    } catch (error) {
      if (newId) await this.dropRemote(newId);
      this.logger.warn(
        { agentId, connectionId: id, ...this.diagnosticOf(error) },
        'edição da conexão MCP falhou; a anterior foi mantida',
      );
      throw failure(error);
    }
    // Só depois de gravar a nova some a antiga.
    if (row.gptmakerMcpId) await this.dropRemote(row.gptmakerMcpId);
    return toView(saved ?? row);
  }

  /** Inicia ou reinicia o OAuth (só agente de motor interno; o do GPTMaker usa a change agent-mcp-oauth). */
  async authorize(
    tenantId: string,
    agentId: string,
    id: string,
    origin?: string | null,
  ): Promise<McpConnectionView> {
    const agent = await this.agents.getById(tenantId, agentId);
    if (hasGptmakerId(agent) && !(await this.isInternal(agent))) throw notFound();
    return this.localOrFail().authorize(tenantId, agentId, id, origin);
  }

  /** Descarta a autorização em curso; a conexão segue aguardando. */
  async cancelAuthorization(tenantId: string, agentId: string, id: string): Promise<void> {
    const agent = await this.agents.getById(tenantId, agentId);
    if (hasGptmakerId(agent) && !(await this.isInternal(agent))) throw notFound();
    return this.localOrFail().cancelAuthorization(tenantId, agentId, id);
  }

  async remove(tenantId: string, agentId: string, id: string): Promise<void> {
    const agent = await this.agents.getById(tenantId, agentId);
    if (!hasGptmakerId(agent) || (await this.isInternal(agent)))
      return this.localOrFail().remove(tenantId, agentId, id);
    const row = await this.connections.find(tenantId, agentId, id);
    if (!row) throw notFound();
    if (row.gptmakerMcpId) {
      try {
        await this.gptmaker.deleteMcp(row.gptmakerMcpId);
      } catch (error) {
        // Já não existe no GPTMaker: conclui só localmente.
        if (!isNotFound(error)) throw failure(error);
      }
    }
    await this.connections.delete(tenantId, agentId, id);
  }

  async tools(tenantId: string, agentId: string, id: string): Promise<McpToolView[]> {
    const agent = await this.agents.getById(tenantId, agentId);
    if (!hasGptmakerId(agent) || (await this.isInternal(agent)))
      return this.localOrFail().tools(tenantId, agentId, id);
    const { row, mcpId } = await this.remoteOf(tenantId, agentId, id);
    return (await this.listTools(row, mcpId)).map(toToolView);
  }

  async setToolActive(
    tenantId: string,
    agentId: string,
    id: string,
    toolId: string,
    active: boolean,
  ): Promise<McpToolView> {
    const agent = await this.agents.getById(tenantId, agentId);
    if (!hasGptmakerId(agent) || (await this.isInternal(agent))) {
      return this.localOrFail().setToolActive(tenantId, agentId, id, toolId, active);
    }
    const { row, mcpId } = await this.remoteOf(tenantId, agentId, id);
    const tool = (await this.listTools(row, mcpId)).find((item) => item.id === toolId);
    if (!tool) {
      throw new DomainError(
        'MCP_TOOL_NOT_FOUND',
        'Ferramenta não encontrada',
        HttpStatus.NOT_FOUND,
      );
    }
    try {
      if (active) await this.gptmaker.activateMcpTool(mcpId, tool.id);
      else await this.gptmaker.deactivateMcpTool(mcpId, tool.id);
    } catch (error) {
      throw failure(error);
    }
    const name = toolName(tool);
    const rest = row.disabledTools.filter((item) => item !== name);
    await this.connections.update(tenantId, agentId, id, {
      disabledTools: active ? rest : [...rest, name],
    });
    return { ...toToolView(tool), active };
  }

  /** Relê as ferramentas do servidor; as novas ficam inativas até o usuário ativar (spec). */
  async sync(tenantId: string, agentId: string, id: string): Promise<McpToolView[]> {
    const agent = await this.agents.getById(tenantId, agentId);
    if (!hasGptmakerId(agent) || (await this.isInternal(agent)))
      return this.localOrFail().sync(tenantId, agentId, id);
    const { row, mcpId } = await this.remoteOf(tenantId, agentId, id);
    const before = new Set((await this.listTools(row, mcpId)).map(toolName));
    try {
      await this.gptmaker.syncMcpTools(mcpId);
    } catch (error) {
      throw await this.lost(row, error);
    }
    const after = await this.listTools(row, mcpId);
    const disabled = new Set(row.disabledTools);
    for (const tool of after) if (!before.has(toolName(tool))) disabled.add(toolName(tool));
    const next = [...disabled];
    try {
      await this.applyTools(mcpId, next);
    } catch (error) {
      throw failure(error);
    }
    await this.connections.update(tenantId, agentId, id, { disabledTools: next });
    return (await this.listTools(row, mcpId)).map(toToolView);
  }

  private localOrFail(): LocalMcpConnections {
    // Só falta no teste unitário do caminho do GPTMaker, que não o injeta.
    if (!this.local) throw new Error('LocalMcpConnections não configurado');
    return this.local;
  }

  private parse(raw: unknown): McpConnectionInput {
    const result = mcpConnectionInputSchemaFor(this.env.NODE_ENV === 'development').safeParse(raw);
    if (!result.success) throw new ZodValidationException(result.error);
    return result.data;
  }

  private connect(gptmakerAgentId: string, input: McpConnectionInput, headers: Headers) {
    return this.gptmaker.addMcp(gptmakerAgentId, {
      name: input.name,
      description: input.description,
      mcpUrl: input.url,
      urlType: input.urlType,
      authType: input.authType,
      ...(input.authType === 'HEADERS' ? { headers } : {}),
    });
  }

  /** Remove no GPTMaker sem falhar a operação: sobra, no máximo, uma conexão sem uso. */
  private async dropRemote(mcpId: string): Promise<void> {
    try {
      await this.gptmaker.deleteMcp(mcpId);
    } catch (error) {
      if (!isNotFound(error)) {
        this.logger.warn({ mcpId, kind: this.kindOf(error) }, 'conexão MCP sem uso não removida');
      }
    }
  }

  /** Ativa as ferramentas que o usuário não desativou e desativa as demais. */
  private async applyTools(mcpId: string, disabled: string[]): Promise<void> {
    const off = new Set(disabled);
    for (const tool of await this.gptmaker.listMcpTools(mcpId)) {
      const want = !off.has(toolName(tool));
      if (tool.active === want) continue;
      if (want) await this.gptmaker.activateMcpTool(mcpId, tool.id);
      else await this.gptmaker.deactivateMcpTool(mcpId, tool.id);
    }
  }

  private async remoteOf(tenantId: string, agentId: string, id: string) {
    await this.agents.getById(tenantId, agentId);
    const row = await this.connections.find(tenantId, agentId, id);
    if (!row) throw notFound();
    if (!row.gptmakerMcpId) {
      throw new DomainError(
        'MCP_CONNECTION_NOT_READY',
        'A conexão ainda não foi concluída; remova e crie de novo',
        HttpStatus.CONFLICT,
      );
    }
    return { row, mcpId: row.gptmakerMcpId };
  }

  private async listTools(row: McpConnectionRow, mcpId: string): Promise<GptMakerMcpTool[]> {
    try {
      return await this.gptmaker.listMcpTools(mcpId);
    } catch (error) {
      throw await this.lost(row, error);
    }
  }

  /** Conexão sumiu no GPTMaker: marca `error` para o usuário remover ou recriar. */
  private async lost(row: McpConnectionRow, error: unknown): Promise<DomainError> {
    if (isNotFound(error)) {
      await this.connections.update(row.tenantId, row.agentId, row.id, {
        status: 'ERROR',
        lastError: LOST,
      });
    }
    return failure(error);
  }

  private kindOf(error: unknown): string {
    return error instanceof GptMakerError ? error.kind : 'UNKNOWN';
  }

  /**
   * Onde a chamada ao GPTMaker falhou, sem corpo nem mensagem (podem repetir URL e cabeçalhos):
   * a operação (`mcp.add`, `mcp.tools`, `mcp.tool.active`...), o status HTTP e se o circuit breaker
   * estava aberto. Sem isso, um 503 não diz em qual etapa do `create` aconteceu.
   */
  private diagnosticOf(error: unknown) {
    if (!(error instanceof GptMakerError)) return { kind: 'UNKNOWN' };
    return {
      kind: error.kind,
      operation: error.operation,
      status: error.status,
      circuitOpen: error.circuitOpen,
    };
  }
}

function toToolView(tool: GptMakerMcpTool): McpToolView {
  return {
    id: tool.id,
    name: toolName(tool),
    description: tool.description ?? null,
    active: tool.active === true,
    notice: null,
  };
}

/**
 * OAuth só vale no agente de motor interno: no agente com espelho o GPTMaker ainda não o conduz
 * (change `agent-mcp-oauth`), então é recusado aqui (design D14).
 */
function forGptmaker(input: McpConnectionInput) {
  if (input.authType === 'OAUTH') {
    throw new DomainError(
      'MCP_OAUTH_UNSUPPORTED',
      'Autenticação OAuth ainda não é suportada nesse agente',
      HttpStatus.UNPROCESSABLE_ENTITY,
    );
  }
  return { ...input, authType: input.authType };
}
