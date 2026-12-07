/**
 * Imagem do Postgres dos testes de integração: `postgres:16-alpine` + pgvector, a mesma de dev e
 * produção (`infra/postgres/Dockerfile`, spec agent-knowledge-base). É construída uma vez por run
 * por `build-postgres-image.ts` (globalSetup do Vitest); o cache do Docker deixa as seguintes
 * quase instantâneas. Use sempre esta constante em `new PostgreSqlContainer(POSTGRES_IMAGE)`.
 */
export const POSTGRES_IMAGE = 'gptmaker-postgres:test';
