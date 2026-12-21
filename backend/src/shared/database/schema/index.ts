// Tabelas por domínio. Ficam em shared/ porque os módulos não podem depender uns dos outros
// e as chaves estrangeiras cruzam domínios; cada módulo acessa só as tabelas que são suas.
export * from './agent-mcp';
export * from './agent-tests';
export * from './ai-keys';
export * from './agent-functions';
export * from './agents';
export * from './backoffice';
export * from './billing';
export * from './crm';
export * from './engine';
export * from './handoff-events';
export * from './knowledge';
export * from './knowledge-gaps';
export * from './models';
export * from './notifications';
export * from './payments';
export * from './reconciliation';
export * from './tenancy';
export * from './triggers';
