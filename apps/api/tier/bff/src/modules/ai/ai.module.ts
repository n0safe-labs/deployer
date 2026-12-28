import { createModuleContext } from '@deployer/nest-effect'
import { EnvModule, EnvService } from '@deployer/shared/config/env/env.module'
import { PlatformSecret } from '@deployer/shared/core/modules/auth/orpc/secrets'
import { ServiceClientRegistry, ServiceClients } from '@deployer/shared/server'

import { InboxModule } from '../inbox/inbox.module'
import { ReleasesModule } from '../releases/releases.module'
import { ReleasesClientsPort } from '../releases/releases.clients.port'
import { ScreenReadService } from '../../shared/screen-read/services/screen-read.service'

import { AiEnvPort } from './ai.ports'
import { AiTransport } from './ai.transport'
import { AiController } from './controllers/ai.controller'
import { AiControlRepository } from './repositories/ai-control.repository'
import { AiSuggestionRepository } from './repositories/ai-suggestion.repository'
import { AiUsageRepository } from './repositories/ai-usage.repository'
import { AiService } from './services/ai.service'

/**
 * AI-assisted operations — advisory answers grounded in the platform's reads.
 *
 * ── WHY THE INBOX AND RELEASES MODULES ARE IMPORTED ───────────────────────
 * The assistant's evidence IS the incident strip and the release diagnosis, not
 * a second read of the same tables. Importing the modules that own those reads
 * keeps one answer: the assistant cannot disagree with the screen, and the
 * runtime's access rule is applied by the same call. `ReleasesModule` exports
 * `ReleasesService` for this (the primary wires that line).
 *
 * ── WHY THE RELEASE READER'S COLLABORATORS ARE DECLARED AGAIN ────────────
 * A module sees its own providers plus the exports of the modules it imports,
 * and `ReleasesModule` exports the service (the primary wires that line). The
 * screen reader and the typed-client port are declared here the same way
 * `ReleasesModule` declares them, so importing the releases module is one
 * export wide instead of reaching into its private providers.
 *
 * ── WHY THE ENV MODULE IS IMPORTED HERE ──────────────────────────────────
 * The provider configuration is environment state, and a module must be
 * assemblable on its own. `AiEnvPort` is bound to the app's one `EnvService`;
 * business code never touches the process environment.
 *
 * ── WHY THIS MODULE OWNS THE LEDGER ──────────────────────────────────────
 * The suggestion and usage rows are BFF bookkeeping (like the attention rows
 * and the upgrade mirror), so they live beside the composition that writes
 * them. No domain service gains an AI dependency.
 */
export class AiModule extends createModuleContext(
    {
        imports: [EnvModule, InboxModule, ReleasesModule],
        controllers: [AiController],
        providers: [
            {
                provide: AiEnvPort,
                useExisting: EnvService,
            },
            {
                provide: ScreenReadService,
                useClass: ScreenReadService.live,
            },
            {
                provide: ReleasesClientsPort,
                useExisting: ServiceClientRegistry,
            },
            {
                provide: AiControlRepository,
                useClass: AiControlRepository.live,
            },
            {
                provide: AiSuggestionRepository,
                useClass: AiSuggestionRepository.live,
            },
            {
                provide: AiUsageRepository,
                useClass: AiUsageRepository.live,
            },
            { provide: AiTransport, useClass: AiTransport.live },
            { provide: AiService, useClass: AiService.live },
        ],
    },
    ServiceClients,
    PlatformSecret
) {}
