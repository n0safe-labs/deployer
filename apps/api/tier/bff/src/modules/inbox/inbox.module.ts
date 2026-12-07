import { createModuleContext } from '@deployer/nest-effect'
import { DatabasePort } from '@deployer/shared/core/modules/database/storage'

import { ServiceClientRegistry } from '@/clients/service-registry'

import { AttentionClientsPort } from '../attention/attention.ports'
import { AttentionStateService } from '../attention/services/attention-state.service'
import { AttentionService } from '../attention/services/attention.service'

import { InboxController } from './controllers/inbox.controller'
import { IncidentController } from './controllers/incident.controller'
import { IncidentRepository } from './repositories/incident.repository'
import { InboxService } from './services/inbox.service'
import { IncidentService } from './services/incident.service'

/**
 * Inbox: the operations inbox, the incident ledger and approval decisions.
 *
 * ── WHY THE ATTENTION PROVIDERS ARE DECLARED AGAIN HERE ─────────────────────
 * Same reason as `BoardModule`: visibility follows Nest, so importing a service from a sibling
 * would also mean exporting its collaborators. The cost is a second in-memory first-seen map for
 * the edge and mesh rows (age resets on restart, per module) until the old inbox route is gone.
 *
 * The clients are NOT declared: they come from the `@Global()` `ServiceClientModule`; this module
 * names only the port over the one registry member the fan-out uses, which the incident reads
 * and the approval calls share. The user's seen / snooze state and the incident audit rows live
 * in the platform database, so the context names it.
 */
export class InboxModule extends createModuleContext(
    {
        controllers: [InboxController, IncidentController],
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
            { provide: InboxService, useClass: InboxService.live },
            { provide: IncidentRepository, useClass: IncidentRepository.live },
            { provide: IncidentService, useClass: IncidentService.live },
        ],
        exports: [IncidentService, IncidentRepository, AttentionClientsPort],
    },
    DatabasePort
) {}
