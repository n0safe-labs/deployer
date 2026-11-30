import { createModuleContext } from '@deployer/nest-effect'
import { DatabasePort } from '@deployer/shared/core/modules/database/storage'

import { ServiceClientRegistry } from '@/clients/service-registry'

import { AttentionClientsPort } from './attention.ports'
import { AttentionController } from './controllers/attention.controller'
import { AttentionStateService } from './services/attention-state.service'
import { AttentionService } from './services/attention.service'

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
export class AttentionModule extends createModuleContext(
    {
        controllers: [AttentionController],
        providers: [
            {
                provide: AttentionClientsPort,
                useExisting: ServiceClientRegistry,
            },
            {
                provide: AttentionStateService,
                useClass: AttentionStateService.live,
            },
            { provide: AttentionService, useClass: AttentionService.live },
        ],
    },
    // The user's seen watermark and quieted rows live in `app_config`: the state
    // service writes through the global database, so the handler's context must
    // name it or the requirement gate names this module.
    DatabasePort
) {}
