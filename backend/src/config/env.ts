import { z } from 'zod';

const booleanFromString = z
  .enum(['true', 'false', '1', '0'])
  .transform((value) => value === 'true' || value === '1');

export const envSchema = z
  .object({
    NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
    APP_ROLE: z.enum(['api', 'worker']).default('api'),
    PORT: z.coerce.number().int().positive().default(3001),
    WORKER_HTTP_PORT: z.coerce.number().int().positive().default(9464),
    LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace']).default('info'),
    LOG_PRETTY: booleanFromString.default(false),
    DATABASE_URL: z.url(),
    REDIS_URL: z.url(),
    RABBITMQ_URL: z.url(),
    /** Chave AES-256 (32 bytes em base64) das colunas cifradas. Gerar: `openssl rand -base64 32`. */
    DATA_ENCRYPTION_KEY: z.string().min(1),
    /** Aplica migrações no start da API (desligar só em testes ou execução manual). */
    RUN_MIGRATIONS: booleanFromString.default(true),

    // GPTMaker (conta partner, workspace único compartilhado — design D2 e D4)
    GPTMAKER_API_URL: z.url().default('https://api.gptmaker.ai/v2'),
    /** Token do partner; nunca vai para o banco nem para o frontend. */
    GPTMAKER_API_TOKEN: z.string().min(1),
    GPTMAKER_WORKSPACE_ID: z.string().min(1),
    /** Limite global de chamadas por segundo (token único, somado entre api e worker). */
    GPTMAKER_RATE_LIMIT_PER_SECOND: z.coerce.number().int().positive().default(5),
    GPTMAKER_TIMEOUT_MS: z.coerce.number().int().positive().default(15_000),
    // Catálogo público de modelos do OpenRouter (spec openrouter-models); sem chave nesta etapa.
    OPENROUTER_API_URL: z.url().default('https://openrouter.ai/api/v1'),
    OPENROUTER_TIMEOUT_MS: z.coerce.number().int().positive().default(10_000),

    // Motor de execução próprio (spec internal-engine). Desligado por padrão: em produção só liga
    // depois das changes do motor e do portal piloto; nada muda para nenhum tenant enquanto desligado.
    INTERNAL_ENGINE_ENABLED: booleanFromString.default(false),
    /** Chave única da CRMThink no OpenRouter (conversas e embeddings); segredo, nunca em log. */
    OPENROUTER_API_KEY: z
      .string()
      .trim()
      .optional()
      .transform((value) => value || undefined),
    /** Tempo máximo de uma chamada de chat ao OpenRouter. */
    OPENROUTER_CHAT_TIMEOUT_MS: z.coerce.number().int().positive().default(60_000),
    // Base de conhecimento do motor interno (spec agent-knowledge-base).
    /** Modelo de embeddings; a base fixa 1536 dimensões (troca de dimensão exige migration). */
    EMBEDDING_MODEL: z.string().trim().min(1).default('openai/text-embedding-3-small'),
    /** Tempo máximo de uma chamada de embeddings ao OpenRouter. */
    EMBEDDING_TIMEOUT_MS: z.coerce.number().int().positive().default(20_000),
    /** Preço do embedding em USD por token, quando o OpenRouter não informar o custo (US$ 0,02 por milhão). */
    EMBEDDING_PRICE_USD_PER_TOKEN: z.coerce.number().nonnegative().default(0.00000002),
    /** Quantos trechos o motor entrega ao modelo por mensagem. */
    KNOWLEDGE_TOP_K: z.coerce.number().int().min(1).max(20).default(4),
    /** Distância de cosseno máxima (0 = idêntico, 2 = oposto) para um trecho contar como relevante. */
    KNOWLEDGE_MAX_DISTANCE: z.coerce.number().min(0).max(2).default(0.6),
    /** Busca por palavras junto com a por sentido (change busca-hibrida-conhecimento); `false` volta só ao vetor. */
    KNOWLEDGE_HYBRID_ENABLED: booleanFromString.default(true),
    /** `ts_rank_cd` mínimo para um trecho achado só por palavras contar (afasta termo genérico). */
    KNOWLEDGE_LEXICAL_MIN_RANK: z.coerce.number().min(0).max(1).default(0.05),
    /** Retenção do texto das conversas do motor interno, em dias (decisão do dono do produto: 90). */
    ENGINE_HISTORY_RETENTION_DAYS: z.coerce.number().int().positive().default(90),
    /** Retenção dos registros de ferramenta do motor (spec engine-tool-call-log, design D6). */
    ENGINE_TOOL_CALL_RETENTION_DAYS: z.coerce.number().int().positive().default(30),
    /**
     * Grava a request e a response de cada chamada ao modelo (spec engine-call-payload). Desligado
     * por padrão: só o ambiente que quer depurar o motor liga.
     */
    ENGINE_CALL_PAYLOAD_ENABLED: booleanFromString.default(false),
    /** Quanto tempo o conteúdo das chamadas ao modelo fica guardado, em dias. */
    ENGINE_CALL_PAYLOAD_RETENTION_DAYS: z.coerce.number().int().positive().default(7),
    /** Máximo de ciclos modelo→ferramenta→modelo em uma resposta. */
    ENGINE_MAX_TOOL_ROUNDS: z.coerce.number().int().positive().default(5),
    /** Teto de tokens gerados em uma resposta. */
    ENGINE_MAX_OUTPUT_TOKENS: z.coerce.number().int().positive().default(2000),
    // Áudio e documento no motor interno (spec agent-media-understanding).
    /** Modelo de transcrição (`/audio/transcriptions` do OpenRouter). */
    ENGINE_TRANSCRIPTION_MODEL: z.string().trim().min(1).default('openai/whisper-large-v3'),
    /** Modelo que carrega a leitura de PDF; o texto vem do leitor, não dele. */
    ENGINE_DOCUMENT_MODEL: z.string().trim().min(1).default('openai/gpt-4o-mini'),
    ENGINE_MEDIA_MAX_ATTACHMENTS: z.coerce.number().int().positive().default(5),
    ENGINE_MEDIA_MAX_AUDIO_MB: z.coerce.number().positive().default(20),
    ENGINE_MEDIA_MAX_DOCUMENT_MB: z.coerce.number().positive().default(10),
    /** Caracteres de texto aproveitados de cada documento. */
    ENGINE_MEDIA_MAX_TEXT_CHARS: z.coerce.number().int().positive().default(20_000),
    /** Teto de respostas por dia, por agente e por tenant (proteção do custo da CRMThink). */
    ENGINE_DAILY_LIMIT_PER_AGENT: z.coerce.number().int().positive().default(1000),
    ENGINE_DAILY_LIMIT_PER_TENANT: z.coerce.number().int().positive().default(5000),
    /** `/conversation` é síncrono na v1 e pode demorar (design D5). */
    GPTMAKER_CONVERSATION_TIMEOUT_MS: z.coerce.number().int().positive().default(60_000),
    /** `mcp/add` conecta no servidor MCP do cliente antes de responder (medido: ~49 s no Bitrix). */
    GPTMAKER_MCP_CONNECT_TIMEOUT_MS: z.coerce.number().int().positive().default(120_000),

    // Backoffice (spec admin-backoffice, design D17): sessão de operador em cookie httpOnly
    /** Inatividade que encerra a sessão. */
    BACKOFFICE_SESSION_IDLE_MINUTES: z.coerce.number().int().positive().default(120),
    /** Duração máxima da sessão, mesmo em uso. */
    BACKOFFICE_SESSION_MAX_HOURS: z.coerce.number().int().positive().default(12),
    /** Dias em que um navegador lembrado entra só com a senha, sem o código do autenticador. */
    BACKOFFICE_TRUSTED_DEVICE_DAYS: z.coerce.number().int().positive().default(30),
    /** Cookie só por HTTPS; desligar apenas em desenvolvimento local (http://localhost). */
    BACKOFFICE_COOKIE_SECURE: booleanFromString.default(true),
    /** Nome que aparece no app autenticador. */
    BACKOFFICE_TOTP_ISSUER: z.string().min(1).default('ThinkFlow AI Backoffice'),

    // Reconciliação diária com o consumo real do GPTMaker (spec usage-reconciliation, design D7)
    /** Fuso dos dias do `credits-spent` (não documentado pelo GPTMaker; a confirmar). */
    RECONCILIATION_TIMEZONE: z.string().min(1).default('America/Sao_Paulo'),
    /** Diferença por agente e dia, em créditos, que não gera ajuste. */
    RECONCILIATION_TOLERANCE_CREDITS: z.coerce.number().int().nonnegative().default(2),
    /** Acima disso o ajuste não é lançado sozinho: fica para revisão, com alerta. */
    RECONCILIATION_REVIEW_THRESHOLD_CREDITS: z.coerce.number().int().positive().default(100),
    /** Dias para trás reprocessados a cada execução (consumo que chega atrasado). */
    RECONCILIATION_LOOKBACK_DAYS: z.coerce.number().int().positive().max(31).default(3),
    /**
     * Quanto o partner paga ao GPTMaker por crédito, em centavos (aceita fração, ex.: 2.5). Sem
     * ele, o relatório do partner mostra o consumo em créditos, sem custo nem margem em reais.
     */
    GPTMAKER_CREDIT_COST_CENTS: z.coerce.number().positive().optional(),

    /** Agentes não removidos por tenant, igual para todos os planos (spec gptmaker-workspace). */
    TENANT_AGENT_LIMIT: z.coerce.number().int().positive().default(5),

    /**
     * Limites de treinamento do tenant sem plano na projeção local (ex.: trial antes do evento da
     * plataforma). Com plano, valem `max_trainings` e `max_document_storage_mb` do `plan_entitlement`.
     */
    TRAINING_DEFAULT_MAX_TRAININGS: z.coerce.number().int().positive().default(10),
    TRAINING_DEFAULT_MAX_STORAGE_MB: z.coerce.number().int().positive().default(50),

    /** Origens do frontend autorizadas por CORS a chamar a API, separadas por vírgula. */
    FRONTEND_ORIGINS: z
      .string()
      .default('http://localhost:3000')
      .transform((value) =>
        value
          .split(',')
          .map((origin) => origin.trim())
          .filter(Boolean),
      ),
    /**
     * URL pública desta API (ex.: `https://api.<dominio>`), base dos webhooks e callbacks que o
     * GPTMaker chama. Em dev, o endereço do túnel para receber os eventos.
     */
    API_PUBLIC_URL: z
      .url()
      .default('http://localhost:3001')
      .transform((value) => value.replace(/\/+$/, '')),
    /**
     * Canal de suporte, o mesmo mostrado no app; a skill de ajuda o indica ao cliente. Vazio (como
     * o compose repassa quando não há canal) vale como ausente.
     */
    PUBLIC_SUPPORT_URL: z.preprocess((value) => value || undefined, z.url().optional()),

    // crmthink-platform: instalação, tokens do Bitrix, sessão do iframe e cobrança (design D3/D9)
    /**
     * Código do app no cadastro da plataforma, um por ambiente (ex.: `crmthink.thinkflow` e
     * `crmthink.homolog-thinkflow`): `aud` do JWT e `appCode` do instalador e dos eventos.
     */
    APP_CODE: z.string().min(1),
    PLATFORM_URL: z.url(),
    /** Chave de API do app (`credentials.apiKey` do cadastro). */
    PLATFORM_API_KEY: z.string().min(1),
    /**
     * Segredos vigentes dos webhooks (`credentials.webhookSecret`), separados por vírgula: durante a
     * rotação ficam o novo e o antigo por até 24h.
     */
    PLATFORM_WEBHOOK_SECRETS: z
      .string()
      .min(1)
      .transform((value) =>
        value
          .split(',')
          .map((secret) => secret.trim())
          .filter(Boolean),
      )
      .pipe(z.array(z.string()).min(1)),
    /** `iss` esperado no JWT da sessão; padrão da plataforma é a própria `PLATFORM_URL`. */
    PLATFORM_JWT_ISSUER: z.url().optional(),
    PLATFORM_TIMEOUT_MS: z.coerce.number().int().positive().default(10_000),
    /** Portal CRMThink e SPAs de Assinaturas e Instalações: links do backoffice para os itens. */
    CRMTHINK_PORTAL_URL: z.url().default('https://crmthink.bitrix24.com.br'),
    CRMTHINK_SPA_SUBSCRIPTIONS: z.coerce.number().int().positive().default(1142),
    CRMTHINK_SPA_INSTALLATIONS: z.coerce.number().int().positive().default(1060),

    // Armazenamento de documentos de treinamento: DigitalOcean Spaces (SeaweedFS em dev), design D14
    /** Endpoint S3 usado pela API (ex.: `https://nyc3.digitaloceanspaces.com`, `http://storage:8333`). */
    STORAGE_ENDPOINT: z.url(),
    /**
     * Endpoint das URLs pré-assinadas (documentos antigos); a assinatura inclui o host. As imagens
     * de treinamento não usam: a API as serve em `/public/training-images`. Sem valor, o mesmo do
     * `STORAGE_ENDPOINT`.
     */
    STORAGE_PUBLIC_ENDPOINT: z.url().optional(),
    /**
     * Prefixo das chaves dos objetos (ex.: `staging`, `production`): staging e produção podem dividir
     * o mesmo bucket e o prefixo mantém os arquivos de cada ambiente separados. Vazio: sem prefixo.
     */
    STORAGE_KEY_PREFIX: z
      .string()
      .trim()
      .regex(
        /^[A-Za-z0-9_-]*(\/[A-Za-z0-9_-]+)*\/?$/,
        'use letras, números, _ e - (partes separadas por /)',
      )
      .transform((value) => value.replace(/^\/+|\/+$/g, ''))
      .optional(),
    STORAGE_REGION: z.string().min(1).default('us-east-1'),
    STORAGE_BUCKET: z.string().min(1).default('gptmaker-trainings'),
    STORAGE_ACCESS_KEY: z.string().min(1),
    STORAGE_SECRET_KEY: z.string().min(1),
    /** `true` para SeaweedFS (bucket no caminho); Spaces aceita o bucket no subdomínio. */
    STORAGE_FORCE_PATH_STYLE: booleanFromString.default(false),
    /** Validade das URLs pré-assinadas; o máximo do SigV4 é 7 dias. */
    STORAGE_PRESIGN_TTL_SECONDS: z.coerce.number().int().positive().max(604_800).default(604_800),

    /**
     * Partições de `channel.inbound` (uma fila e um consumidor cada; ordem por diálogo). Mudar o
     * número redistribui os diálogos entre as filas: só com as filas vazias.
     */
    CHANNEL_INBOUND_PARTITIONS: z.coerce.number().int().positive().max(64).default(4),
    /**
     * Esperas entre as tentativas de uma mensagem do chatbot, em ms, separadas por vírgula
     * (design D5: 10 s, 1 min, 5 min). Esgotadas, a mensagem vai para a DLQ.
     */
    CHANNEL_RETRY_DELAYS_MS: z
      .string()
      .default('10000,60000,300000')
      .transform((value) =>
        value
          .split(',')
          .map((item) => Number(item.trim()))
          .filter((item) => Number.isInteger(item) && item > 0),
      )
      .pipe(z.array(z.number()).min(1).max(10)),
    /**
     * Janela de junção das mensagens seguidas do cliente no mesmo diálogo (spec
     * inbound-message-batching): o lote só segue ao agente depois desse tempo sem mensagem nova.
     * `0` desliga e mantém uma resposta por mensagem.
     */
    CHANNEL_DEBOUNCE_MS: z.coerce.number().int().min(0).max(30_000).default(3000),
    /** Teto do lote desde a primeira mensagem (com tolerância de uma janela). */
    CHANNEL_DEBOUNCE_MAX_MS: z.coerce.number().int().positive().max(120_000).default(10_000),

    /** Chamadas por segundo por portal Bitrix24 (limite do plano ~2 req/s, design D13). */
    BITRIX_RATE_LIMIT_PER_SECOND: z.coerce.number().int().positive().default(2),
    BITRIX_TIMEOUT_MS: z.coerce.number().int().positive().default(15_000),

    // Ferramentas do agente sobre o CRM (spec agent-crm-tools, design S9)
    /**
     * Liga a intenção "Consultar cliente no CRM" e o servidor MCP. Desligado, as rotas respondem
     * 404, a ativação é recusada e o painel esconde as telas.
     */
    CRM_TOOLS_ENABLED: booleanFromString.default(false),
    /** Chamadas por minuto por agente, somando a intenção e o MCP. */
    CRM_TOOLS_RATE_PER_MINUTE: z.coerce.number().int().positive().default(60),

    // Revisão do preenchimento da função por IA (spec agent-knowledge-review, design D5, D7 e D9)
    VIBECODE_BASE_URL: z.url().default('https://vibecode.bitrix24.com'),
    /** Modelo fixo da revisão, igual para todos os clientes. */
    VIBECODE_REVIEW_MODEL: z.string().min(1).default('bitrix/bitrixgpt-5.5'),
    /**
     * Chave Vibecode da CRMThink, usada por quem não tem chave própria (cobra créditos do app).
     * Vazia, só quem tem chave própria revisa por IA.
     */
    VIBECODE_PLATFORM_API_KEY: z
      .string()
      .trim()
      .optional()
      .transform((value) => value || undefined),
    /**
     * Interruptor da chave da CRMThink. Desligado (padrão), a ajuda e a revisão por IA só funcionam
     * para quem cadastrou chave própria, mesmo com `VIBECODE_PLATFORM_API_KEY` preenchida. Ligar
     * reativa a chave da CRMThink para os demais, sem deploy de código.
     */
    VIBECODE_PLATFORM_FALLBACK: booleanFromString.default(false),
    /** Revisões de campo por minuto com a chave da CRMThink, somando todos os clientes. */
    VIBECODE_PLATFORM_RPM: z.coerce.number().int().positive().default(200),
    /** Por chamada ao Vibecode (a revisão de um campo é síncrona). */
    VIBECODE_TIMEOUT_MS: z.coerce.number().int().positive().default(60_000),
    /** Créditos debitados por campo revisado com a chave da CRMThink. */
    REVIEW_CREDITS_PER_FIELD: z.coerce.number().int().nonnegative().default(2),
    /**
     * Créditos debitados por análise de alucinação com a chave da CRMThink. Ausente (ou vazio) vale o
     * preço de um campo revisado; vazio nunca vira 0, que deixaria a análise de graça.
     */
    HALLUCINATION_CREDITS_PER_ANALYSIS: z.preprocess(
      (value) => (typeof value === 'string' && value.trim() === '' ? undefined : value),
      z.coerce.number().int().nonnegative().optional(),
    ),
    // Nota de resumo para o atendente na transferência (spec agent-handoff-note).
    HANDOFF_NOTE_ENABLED: booleanFromString.default(false),
    // Ferramenta `registrar_lacuna` do motor interno (spec agent-unanswered-questions): desligada,
    // o modelo não a recebe e o prompt fica como era.
    ENGINE_GAP_TOOL_ENABLED: booleanFromString.default(false),
    /** Modelo do OpenRouter do resumo; cadastrado no catálogo para o custo ser registrado. */
    HANDOFF_NOTE_MODEL: z.string().trim().min(1).default('anthropic/claude-haiku-5.5'),
    // Análise de uma resposta do agente por IA (spec agent-response-analysis).
    /** Modelo do OpenRouter que faz a análise (precisa seguir o formato JSON pedido). */
    RESPONSE_ANALYSIS_MODEL: z.string().trim().min(1).default('anthropic/claude-sonnet-4.5'),
    /** Créditos do pacote por análise nova; 0 liga a análise sem cobrar. */
    RESPONSE_ANALYSIS_CREDITS: z.coerce.number().int().nonnegative().default(5),
    /** Análises novas por cliente na janela de uma hora. */
    RESPONSE_ANALYSIS_TENANT_PER_HOUR: z.coerce.number().int().positive().default(20),
    /** Análises novas por minuto, somando todos os clientes. */
    RESPONSE_ANALYSIS_PLATFORM_RPM: z.coerce.number().int().positive().default(30),
  })
  .superRefine((env, ctx) => {
    if (env.CHANNEL_DEBOUNCE_MAX_MS < env.CHANNEL_DEBOUNCE_MS) {
      ctx.addIssue({
        code: 'custom',
        path: ['CHANNEL_DEBOUNCE_MAX_MS'],
        message: 'não pode ser menor que CHANNEL_DEBOUNCE_MS',
      });
    }
    // Motor ligado sem chave: toda resposta falharia com erro permanente e iria para a DLQ.
    if (env.INTERNAL_ENGINE_ENABLED && !env.OPENROUTER_API_KEY) {
      ctx.addIssue({
        code: 'custom',
        path: ['OPENROUTER_API_KEY'],
        message: 'obrigatória com INTERNAL_ENGINE_ENABLED=true',
      });
    }
  });

export type Env = z.infer<typeof envSchema>;
export type AppRole = Env['APP_ROLE'];

/** Lê e valida as variáveis de ambiente; falha no boot com a lista de problemas. */
export function loadEnv(source: NodeJS.ProcessEnv = process.env): Env {
  const result = envSchema.safeParse(source);
  if (!result.success) {
    const issues = result.error.issues
      .map((issue) => `  - ${issue.path.join('.')}: ${issue.message}`)
      .join('\n');
    throw new Error(`Configuração inválida:\n${issues}`);
  }
  return result.data;
}
