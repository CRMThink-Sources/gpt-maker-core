import { Injectable, Logger } from '@nestjs/common';
import { z } from 'zod';
import { AgentMcpRepository, type McpConnectionRow } from './agent-mcp.repository';
import { McpClientError, McpClientService, type McpTarget } from './mcp-client.service';
import { McpOAuthService } from './mcp-oauth.service';
import { mcpToolName } from './mcp-names';
import { mcpResultToText } from './mcp-result';
import { headersOf } from './mcp-view';
import type { McpToolSnapshot } from '../../shared/database/schema/index';

/** Ferramenta MCP como o modelo a recebe (o motor monta o `ChatTool` com isto). */
export interface McpOffer {
  name: string;
  /** Nome original da ferramenta no servidor, com que as instruções do cliente a citam. */
  label: string;
  description: string;
  parameters: Record<string, unknown>;
}

/** Subconjunto dos resultados de ferramenta do motor (`ToolOutcome`). */
export type McpRunOutcome = 'ok' | 'invalid' | 'not_found' | 'unavailable' | 'timeout' | 'failed';

export interface McpRunResult {
  /** Texto que volta ao modelo; nunca URL, cabeçalho, segredo nem mensagem técnica. */
  text: string;
  outcome: McpRunOutcome;
}

interface Resolved extends McpOffer {
  row: McpConnectionRow;
  tool: McpToolSnapshot;
}

const NOT_FOUND =
  'Essa ferramenta não existe. Use apenas as ferramentas oferecidas e responda ao cliente sem ela.';
const UNAVAILABLE =
  'A ação não está disponível agora. Peça desculpas ao cliente e diga que a equipe vai dar continuidade.';
const TIMEOUT_TEXT =
  'A ação demorou demais e pode ainda não ter terminado. Peça desculpas ao cliente e diga que a equipe vai confirmar.';
const FAILED =
  'A ferramenta não concluiu a ação. Peça desculpas ao cliente e diga que a equipe vai dar continuidade.';

const EMPTY_PARAMETERS = { type: 'object', properties: {} };

/**
 * Ferramentas MCP do cliente no motor interno (spec engine-mcp-connections, design D5 e D6). Tudo
 * parte do tenant e do agente da conversa: o nome que o modelo escreve só escolhe entre as
 * ferramentas ativas das conexões desse agente. `run` nunca lança.
 */
@Injectable()
export class McpRuntimeService {
  private readonly logger = new Logger(McpRuntimeService.name);

  constructor(
    private readonly connections: AgentMcpRepository,
    private readonly client: McpClientService,
    private readonly oauth: McpOAuthService,
  ) {}

  /**
   * Ferramentas ativas das conexões locais e conectadas do agente, lidas do snapshot (sem rede).
   * `taken` são os nomes que o motor já oferece (intenções e CRM), para nunca colidirem.
   */
  async offers(
    tenantId: string,
    agentId: string,
    taken: Iterable<string> = [],
  ): Promise<McpOffer[]> {
    return (await this.resolveAll(tenantId, agentId, taken)).map(
      ({ name, description, parameters, tool }) => ({
        name,
        label: tool.name,
        description,
        parameters,
      }),
    );
  }

  async run(
    tenantId: string,
    agentId: string,
    name: string,
    rawArguments: string,
    taken: Iterable<string> = [],
  ): Promise<McpRunResult> {
    const found = (await this.resolveAll(tenantId, agentId, taken)).find(
      (item) => item.name === name,
    );
    if (!found) return { text: NOT_FOUND, outcome: 'not_found' };

    const args = parseArguments(found.tool, rawArguments);
    if (!args.ok) return { text: args.message, outcome: 'invalid' };

    try {
      const output = await this.client.callTool(
        await this.targetOf(found.row),
        found.tool.name,
        args.value,
      );
      if (output.isError === true) return { text: FAILED, outcome: 'failed' };
      return { text: mcpResultToText(output), outcome: 'ok' };
    } catch (error) {
      if (error instanceof McpClientError && error.kind === 'TIMEOUT') {
        return { text: TIMEOUT_TEXT, outcome: 'timeout' };
      }
      // Servidor OAuth que recusou o token mesmo depois de renovar: a autorização se perdeu.
      if (
        error instanceof McpClientError &&
        error.kind === 'UNAUTHORIZED' &&
        found.row.authType === 'OAUTH'
      ) {
        await this.oauth.markReauthRequired(found.row).catch(() => undefined);
      }
      // Só a categoria em log (e nunca URL, cabeçalho ou corpo).
      this.logger.warn(
        { agentId, kind: error instanceof McpClientError ? error.kind : 'UNKNOWN' },
        'ferramenta MCP indisponível',
      );
      return { text: UNAVAILABLE, outcome: 'unavailable' };
    }
  }

  /** Destino da chamada; no OAuth renova o token se for preciso (design D9). */
  private async targetOf(row: McpConnectionRow): Promise<McpTarget> {
    if (row.authType !== 'OAUTH') {
      return { url: row.url, urlType: row.urlType, headers: headersOf(row) };
    }
    await this.oauth.ensureFresh(row);
    return {
      url: row.url,
      urlType: row.urlType,
      headers: {},
      authProvider: this.oauth.providerFor(row),
    };
  }

  private async resolveAll(
    tenantId: string,
    agentId: string,
    taken: Iterable<string>,
  ): Promise<Resolved[]> {
    const used = new Set(taken);
    const rows = (await this.connections.list(tenantId, agentId)).filter(
      // Só conexão local e conectada: a do GPTMaker é invocada por ele, não pelo motor.
      (row) => row.gptmakerMcpId === null && row.status === 'CONNECTED',
    );
    const out: Resolved[] = [];
    for (const row of rows) {
      const off = new Set(row.disabledTools);
      for (const tool of row.toolsSnapshot) {
        if (off.has(tool.name) || tool.notice === 'schema_too_large') continue;
        out.push({
          name: mcpToolName(row, tool.name, used),
          label: tool.name,
          description: tool.description?.trim() || tool.name,
          parameters: isObjectSchema(tool.inputSchema) ? tool.inputSchema : EMPTY_PARAMETERS,
          row,
          tool,
        });
      }
    }
    return out;
  }
}

function isObjectSchema(schema: Record<string, unknown>): boolean {
  return schema.type === 'object';
}

/**
 * Argumentos do modelo contra o esquema do servidor. Só os caminhos dos campos vão na mensagem
 * (valores podem ser texto do cliente final). Esquema que o conversor não entende não bloqueia:
 * o servidor valida.
 */
function parseArguments(
  tool: McpToolSnapshot,
  raw: string,
): { ok: true; value: Record<string, unknown> } | { ok: false; message: string } {
  let parsed: unknown;
  try {
    parsed = raw.trim() ? JSON.parse(raw) : {};
  } catch {
    return {
      ok: false,
      message: 'Os argumentos não são um JSON válido. Chame a ferramenta de novo.',
    };
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return { ok: false, message: 'Os argumentos devem ser um objeto com os campos pedidos.' };
  }
  let schema: z.ZodType;
  try {
    schema = z.fromJSONSchema(tool.inputSchema as never) as z.ZodType;
  } catch {
    return { ok: true, value: parsed as Record<string, unknown> };
  }
  const result = schema.safeParse(parsed);
  if (result.success) return { ok: true, value: parsed as Record<string, unknown> };
  const fields = [
    ...new Set(result.error.issues.map((issue) => issue.path.join('.') || '(argumentos)')),
  ];
  return {
    ok: false,
    message: `Corrija os campos ${fields.join(', ')} conforme o esquema da ferramenta e chame de novo.`,
  };
}
