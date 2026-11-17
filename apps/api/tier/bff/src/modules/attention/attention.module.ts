import { createModuleContext } from '@deployer/nest-effect'

import { ServiceClientRegistry } from '@/clients/service-registry'

import { AttentionClientsPort } from './attention.ports'
import { AttentionController } from './controllers/attention.controller'
import { AttentionService } from './services/attention.service'
import { AttentionStateService } from './services/attention-state.service'

/**
 * The operations inbox.
 *
 * ── WHY THE READERS ARE DECLARED HERE ───────────────────────────────────────
 * `AttentionService` and `AttentionStateService` are consumed only by this
 * controller, so declaring them at `BffModule` level would give every imported
 * module scope it does not need. The clients are NOT declared: they come from the
 * `@Global()` `ServiceClientModule`, and this module names only the port over the
 * one registry member the fan-out uses.
 */
export class AttentionModule extends createModuleContext({
    controllers: [AttentionController],
    providers: [
        { provide: AttentionClientsPort, useExisting: ServiceClientRegistry },
        {
            provide: AttentionStateService,
            useClass: AttentionStateService.live,
        },
        { provide: AttentionService, useClass: AttentionService.live },
    ],
}) {}
