import { execFileSync } from 'node:child_process';
import { resolve } from 'node:path';
import { POSTGRES_IMAGE } from './postgres-image';

/** globalSetup do projeto de integração: garante a imagem do Postgres com pgvector. */
export default function buildPostgresImage(): void {
  // Os testes rodam com a raiz de `backend/` como diretório de trabalho.
  const context = resolve(process.cwd(), '..', 'infra', 'postgres');
  try {
    execFileSync('docker', ['build', '--quiet', '-t', POSTGRES_IMAGE, context], {
      stdio: ['ignore', 'ignore', 'inherit'],
    });
  } catch (error) {
    throw new Error(
      `Não foi possível construir a imagem ${POSTGRES_IMAGE} (infra/postgres): o Docker está rodando? ${(error as Error).message}`,
    );
  }
}
