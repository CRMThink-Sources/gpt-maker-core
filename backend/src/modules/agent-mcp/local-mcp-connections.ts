import { HttpStatus, Injectable } from '@nestjs/common';
import type { McpConnectionInput, McpConnectionView, McpToolView } from '@gptmaker/contracts';
import { DomainError } from '../../shared/http/api-exception.filter';
import type { McpToolSnapshot } from '../../shared/database/schema/index';
import { AgentMcpRepository, type McpConnectionRow } from './agent-mcp.repository';
import { McpClientError, McpClientService, type McpTarget } from './mcp-client.service';
import { McpOAuthService } from './mcp-oauth.service';
import { buildSnapshot, MCP_MAX_ACTIVE_TOOLS_PER_AGENT, nextDisabledTools } from './mcp-tools';
import { headersOf, notFound, resolveHeaders, toView } from './mcp-view';

/** Texto ao usuário a partir da categoria; nunca a mensagem do SDK (pode repetir URL e cabeçalhos). */
function failureOf(error: unknown): DomainError {
  const kind = error instanceof McpClientError ? error.kind : 'UNREACHABLE';
  switch (kind) {
    case 'BLOCKED':
      return new DomainError(
        'MCP_CONNECTION_FAILED',
        'O endereço do servidor MCP não é permitido; use uma URL pública acessível pela internet',
        HttpStatus.UNPROCESSABLE_ENTITY,
      );
    case 'UNAUTHORIZED':
      return new DomainError(
        'MCP_CONNECTION_FAILED',
        'O servidor MCP recusou a autenticação; confira os cabeçalhos',
        HttpStatus.UNPROCESSABLE_ENTITY,
      );
    case 'PROTOCOL':
      return new DomainError(
        'MCP_CONNECTION_FAILED',
        'O endereço não respondeu como um servidor MCP; confira a URL e o tipo de conexão',
        HttpStatus.UNPROCESSABLE_ENTITY,
      );
    case 'TIMEOUT':
      return new DomainError(
        'MCP_CONNECTION_FAILED',
        'O servidor MCP demorou demais para responder; tente novamente em instantes',
        HttpStatus.SERVICE_UNAVAILABLE,
      );
    default:
      return new DomainError(
        'MCP_CONNECTION_FAILED',
        'Não foi possível conectar ao servidor MCP; confira a URL, o tipo de conexão e se ele está acessível pela internet',
        HttpStatus.SERVICE_UNAVAILABLE,
      );
  }
}

const toolNotFound = () =>
  new DomainError('MCP_TOOL_NOT_FOUND', 'Ferramenta não encontrada', HttpStatus.NOT_FOUND);

export function toToolView(tool: McpToolSnapshot, disabled: Set<string>): McpToolView {
  return {
    // No motor interno o id da ferramenta é o nome dela (design D5).
    id: tool.name,
    name: tool.name,
    description: tool.description,
    active: !disabled.has(tool.name) && tool.notice !== 'schema_too_large',
    notice: tool.notice ?? null,
  };
}

/**
 * Conexões MCP de agente de motor interno (spec engine-mcp-connections, design D1): o ThinkFlow
 * conecta direto no servidor do cliente, sem GPTMaker. O agente já foi conferido pelo chamador
 * (tenant e agente); aqui toda consulta continua filtrando por tenant e agente.
 */
@Injectable()
export class LocalMcpConnections {
  constructor(
    private readonly connections: AgentMcpRepository,
    private readonly client: McpClientService,
    private readonly oauth: McpOAuthService,
  ) {}

  async create(
    tenantId: string,
    agentId: string,
    input: McpConnectionInput,
    origin?: string | null,
  ): Promise<McpConnectionView> {
    if (input.authType === 'OAUTH') return this.createOAuth(tenantId, agentId, input, origin);
    const headers = resolveHeaders(input, {});
    // Conecta antes de salvar: o que não conectou não fica salvo (spec, "Cadastro").
    const { tools, truncated } = await this.read({
      url: input.url,
      urlType: input.urlType,
      headers,
    });
    const row = await this.connections.insert(tenantId, agentId, {
      name: input.name,
      description: input.description,
      url: input.url,
      urlType: input.urlType,
      authType: input.authType,
      headersEncrypted: JSON.stringify(headers),
      // Ferramentas começam inativas até o administrador ativar.
      disabledTools: tools.map((tool) => tool.name),
      toolsSnapshot: tools,
      toolsTruncated: truncated,
      status: 'CONNECTED',
      lastError: null,
      gptmakerMcpId: null,
    });
    return toView(row);
  }

  async update(
    tenantId: string,
    agentId: string,
    id: string,
    input: McpConnectionInput,
    origin?: string | null,
  ): Promise<McpConnectionView> {
    const row = await this.connections.find(tenantId, agentId, id);
    if (!row) throw notFound();
    if (input.authType === 'OAUTH') return this.updateOAuth(row, input, origin);
    const headers = resolveHeaders(input, headersOf(row));
    const { tools, truncated } = await this.read({
      url: input.url,
      urlType: input.urlType,
      headers,
    });
    // Saiu do OAuth para cabeçalhos ou sem autenticação: os tokens deixam de existir, mas só depois
    // de a nova configuração ter conectado (falha de leitura não deixa a linha OAuth sem tokens).
    if (row.authType === 'OAUTH') await this.oauth.drop(row);
    const saved = await this.connections.update(tenantId, agentId, id, {
      name: input.name,
      description: input.description,
      url: input.url,
      urlType: input.urlType,
      authType: input.authType,
      headersEncrypted: JSON.stringify(headers),
      toolsSnapshot: tools,
      toolsTruncated: truncated,
      disabledTools: nextDisabledTools(row.toolsSnapshot, row.disabledTools, tools),
      status: 'CONNECTED',
      lastError: null,
    });
    return toView(saved ?? row);
  }

  /**
   * Remove a conexão. No OAuth tenta revogar o token no provedor antes (a falha não impede a
   * remoção); os tokens saem em cascata pelo banco.
   */
  async remove(tenantId: string, agentId: string, id: string): Promise<void> {
    const row = await this.connections.find(tenantId, agentId, id);
    if (!row) throw notFound();
    if (row.authType === 'OAUTH') await this.oauth.revoke(row);
    await this.connections.delete(tenantId, agentId, id);
  }

  async cancelAuthorization(tenantId: string, agentId: string, id: string): Promise<void> {
    const row = await this.require(tenantId, agentId, id);
    if (row.authType !== 'OAUTH') return;
    await this.oauth.cancel(row);
  }

  /** Inicia ou reinicia a autorização de uma conexão aguardando ou com a autorização perdida. */
  async authorize(
    tenantId: string,
    agentId: string,
    id: string,
    origin?: string | null,
  ): Promise<McpConnectionView> {
    const row = await this.require(tenantId, agentId, id);
    if (row.authType !== 'OAUTH') {
      throw new DomainError(
        'MCP_NOT_OAUTH',
        'Esta conexão não usa autenticação OAuth',
        HttpStatus.CONFLICT,
      );
    }
    if (row.status === 'CONNECTED') {
      throw new DomainError(
        'MCP_ALREADY_AUTHORIZED',
        'Esta conexão já está autorizada',
        HttpStatus.CONFLICT,
      );
    }
    return toView(row, await this.oauth.start(row, origin));
  }

  async tools(tenantId: string, agentId: string, id: string): Promise<McpToolView[]> {
    const row = await this.require(tenantId, agentId, id);
    const disabled = new Set(row.disabledTools);
    return row.toolsSnapshot.map((tool) => toToolView(tool, disabled));
  }

  async setToolActive(
    tenantId: string,
    agentId: string,
    id: string,
    toolId: string,
    active: boolean,
  ): Promise<McpToolView> {
    const row = await this.require(tenantId, agentId, id);
    const tool = row.toolsSnapshot.find((item) => item.name === toolId);
    if (!tool) throw toolNotFound();
    const disabled = new Set(row.disabledTools);
    if (active && disabled.has(tool.name)) {
      if (tool.notice === 'schema_too_large') {
        throw new DomainError(
          'MCP_TOOL_TOO_LARGE',
          'O esquema desta ferramenta é grande demais e ela não pode ser ativada',
          HttpStatus.UNPROCESSABLE_ENTITY,
        );
      }
      if ((await this.activeCount(tenantId, agentId)) >= MCP_MAX_ACTIVE_TOOLS_PER_AGENT) {
        throw new DomainError(
          'MCP_TOOL_LIMIT',
          `Um agente pode ter até ${MCP_MAX_ACTIVE_TOOLS_PER_AGENT} ferramentas MCP ativas`,
          HttpStatus.UNPROCESSABLE_ENTITY,
        );
      }
    }
    if (active) disabled.delete(tool.name);
    else disabled.add(tool.name);
    await this.connections.update(tenantId, agentId, id, { disabledTools: [...disabled] });
    return toToolView(tool, disabled);
  }

  /** Relê as ferramentas do servidor; as novas ficam inativas e a escolha anterior é preservada. */
  async sync(tenantId: string, agentId: string, id: string): Promise<McpToolView[]> {
    const row = await this.require(tenantId, agentId, id);
    let read: { tools: McpToolSnapshot[]; truncated: boolean };
    try {
      read = await this.read(this.targetOf(row));
    } catch (error) {
      await this.connections.update(tenantId, agentId, id, {
        status: 'ERROR',
        lastError: error instanceof DomainError ? error.message : 'Falha ao sincronizar',
      });
      throw error;
    }
    const disabled = nextDisabledTools(row.toolsSnapshot, row.disabledTools, read.tools);
    await this.connections.update(tenantId, agentId, id, {
      toolsSnapshot: read.tools,
      toolsTruncated: read.truncated,
      disabledTools: disabled,
      status: 'CONNECTED',
      lastError: null,
    });
    const off = new Set(disabled);
    return read.tools.map((tool) => toToolView(tool, off));
  }

  private async require(tenantId: string, agentId: string, id: string): Promise<McpConnectionRow> {
    const row = await this.connections.find(tenantId, agentId, id);
    if (!row) throw notFound();
    return row;
  }

  /** Ferramentas ativas do agente em todas as conexões (limite do spec "Limites das ferramentas"). */
  private async activeCount(tenantId: string, agentId: string): Promise<number> {
    const rows = await this.connections.list(tenantId, agentId);
    return rows.reduce((total, row) => {
      const off = new Set(row.disabledTools);
      return total + row.toolsSnapshot.filter((tool) => !off.has(tool.name)).length;
    }, 0);
  }

  private targetOf(row: McpConnectionRow): McpTarget {
    return { url: row.url, urlType: row.urlType, headers: headersOf(row) };
  }

  private async read(target: McpTarget) {
    try {
      return buildSnapshot(await this.client.listTools(target));
    } catch (error) {
      throw failureOf(error);
    }
  }

  /** Cadastro com OAuth: a linha nasce aguardando autorização; se o servidor não oferece OAuth, some. */
  private async createOAuth(
    tenantId: string,
    agentId: string,
    input: McpConnectionInput,
    origin?: string | null,
  ): Promise<McpConnectionView> {
    const row = await this.connections.insert(tenantId, agentId, {
      name: input.name,
      description: input.description,
      url: input.url,
      urlType: input.urlType,
      authType: 'OAUTH',
      headersEncrypted: JSON.stringify({}),
      disabledTools: [],
      toolsSnapshot: [],
      toolsTruncated: false,
      status: 'PENDING_AUTH',
      lastError: null,
      gptmakerMcpId: null,
    });
    try {
      return toView(row, await this.oauth.start(row, origin));
    } catch (error) {
      // Sem conexão parcial: o que não consegue nem iniciar a autorização não fica salvo.
      await this.connections.delete(tenantId, agentId, row.id).catch(() => undefined);
      throw error;
    }
  }

  /** Mudar a URL ou o tipo (ou passar a OAuth) exige nova autorização; mudar só o nome, não. */
  private async updateOAuth(
    row: McpConnectionRow,
    input: McpConnectionInput,
    origin?: string | null,
  ): Promise<McpConnectionView> {
    const patch = {
      name: input.name,
      description: input.description,
      url: input.url,
      urlType: input.urlType,
      authType: 'OAUTH' as const,
      headersEncrypted: JSON.stringify({}),
    };
    const changed =
      row.authType !== 'OAUTH' || row.url !== input.url || row.urlType !== input.urlType;
    if (!changed) {
      const saved = await this.connections.update(row.tenantId, row.agentId, row.id, patch);
      return toView(saved ?? row);
    }
    // Servidor ou provedor novo: os tokens e o cliente registrado antigos não valem.
    await this.oauth.drop(row);
    const saved =
      (await this.connections.update(row.tenantId, row.agentId, row.id, {
        ...patch,
        status: 'PENDING_AUTH',
        lastError: null,
      })) ?? row;
    return toView(saved, await this.oauth.start(saved, origin));
  }
}
