import { Module } from '@nestjs/common';
import { ENV } from '../../config/config.module';
import type { Env } from '../../config/env';
import { GptMakerModule } from '../gptmaker';
import { InternalModelService } from './internal-model.service';
import { ModelCatalogService } from './model-catalog.service';
import { ModelSeeder } from './model-seed';
import { OpenRouterCatalogService } from './openrouter/openrouter-catalog.service';
import { OpenRouterChatClient } from './openrouter/openrouter-chat.client';
import { OpenRouterClient } from './openrouter/openrouter.client';
import { PricingSettingsService } from './pricing-settings.service';

@Module({
  imports: [GptMakerModule],
  providers: [
    ModelCatalogService,
    ModelSeeder,
    PricingSettingsService,
    OpenRouterCatalogService,
    InternalModelService,
    {
      provide: OpenRouterClient,
      inject: [ENV],
      useFactory: (env: Env) =>
        new OpenRouterClient({
          baseUrl: env.OPENROUTER_API_URL,
          timeoutMs: env.OPENROUTER_TIMEOUT_MS,
        }),
    },
    {
      provide: OpenRouterChatClient,
      inject: [ENV],
      useFactory: (env: Env) =>
        new OpenRouterChatClient({
          baseUrl: env.OPENROUTER_API_URL,
          apiKey: env.OPENROUTER_API_KEY,
          timeoutMs: env.OPENROUTER_CHAT_TIMEOUT_MS,
        }),
    },
  ],
  exports: [
    OpenRouterChatClient,
    ModelCatalogService,
    PricingSettingsService,
    OpenRouterCatalogService,
    InternalModelService,
  ],
})
export class ModelsModule {}
