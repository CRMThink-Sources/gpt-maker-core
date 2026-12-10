import { Inject, Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import type Redis from 'ioredis';
import { newTraceId, runWithContext } from '../../shared/context/request-context';
import { DistributedLock } from '../../shared/redis/distributed-lock';
import { REDIS } from '../../shared/redis/redis.module';
import { AgentMcpOAuthRepository } from './agent-mcp-oauth.repository';

/**
 * Limpeza dos fluxos de OAuth que expiraram sem concluir (spec engine-mcp-oauth, design D10): some
 * o verificador PKCE e o `state`. Os tokens e o cliente registrado não são tocados.
 */
@Injectable()
export class McpOAuthCleanupJob {
  private readonly logger = new Logger(McpOAuthCleanupJob.name);
  private readonly lock: DistributedLock;

  constructor(
    private readonly repository: AgentMcpOAuthRepository,
    @Inject(REDIS) redis: Redis,
  ) {
    this.lock = new DistributedLock(redis);
  }

  @Cron('17 * * * *', { name: 'mcp-oauth-cleanup' })
  async run(): Promise<void> {
    await runWithContext({ traceId: newTraceId() }, async () => {
      try {
        const outcome = await this.lock.runExclusive('job:mcp-oauth-cleanup', 10 * 60_000, () =>
          this.repository.clearExpiredFlows(),
        );
        if (outcome.ran && outcome.result) {
          this.logger.log({ count: outcome.result }, 'autorizações OAuth MCP vencidas descartadas');
        }
      } catch (error) {
        this.logger.error({ err: error }, 'job de limpeza do OAuth MCP falhou');
      }
    });
  }
}
