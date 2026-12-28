import { createModuleContext } from '@deployer/nest-effect'
import { PlatformSecret } from '@deployer/shared/core/modules/auth/orpc/secrets'
import { ServiceClientRegistry, ServiceClients } from '@deployer/shared/server'

import { AttentionClientsPort } from '../attention/attention.clients.port'
import { AttentionItemRepository } from '../attention/repositories/attention-item.repository'
import { AttentionInboxService } from '../attention/services/attention-inbox/attention-inbox.service'
import { AttentionStateService } from '../attention/services/attention-state/attention-state.service'
import { AttentionService } from '../attention/services/attention/attention.service'

import { InboxController } from './controllers/inbox.controller'
import { IncidentPostmortemController } from './controllers/incident-postmortem.controller'
import { IncidentController } from './controllers/incident.controller'
import { IncidentPostmortemRepository } from './repositories/incident-postmortem.repository'
import { IncidentRepository } from './repositories/incident.repository'
import { InboxService } from './services/inbox/inbox.service'
import { IncidentPostmortemService } from './services/incident-postmortem/incident-postmortem.service'
import { IncidentService } from './services/incident/incident.service'

import type { AttentionItemRepositoryShape } from '../attention/repositories/attention-item.repository'

/**
 * Inbox: the operations inbox, the incident ledger and approval decisions.
 *
 * ── WHY THE ATTENTION PROVIDERS ARE DECLARED AGAIN HERE ─────────────────────
 * Same reason as `BoardModule`: visibility follows Nest, so importing a service from a sibling
 * would also mean exporting its collaborators. The inbox is the module that owns the persisted
 * rows and the outbox consumer; the Board still reads the legacy shape, which now stores its
 * state in the same table, so the two screens cannot disagree about seen/snooze/dismiss.
 *
 * `ServiceClients` and `PlatformSecret` are extra context keys because the incident
 * repository signs a system-actor claim and asks identity to append incident audit rows.
 * Outbox consumption lives in identity with the `attention_items` table it writes.
 */
export class InboxModule extends createModuleContext(
    {
        controllers: [
            InboxController,
            IncidentController,
            IncidentPostmortemController,
        ],
        providers: [
            {
                provide: AttentionClientsPort,
                useExisting: ServiceClientRegistry,
            },
            {
                provide: AttentionStateService,
                useClass: AttentionStateService.live,
            },
            {
                provide: AttentionItemRepository,
                useClass: AttentionItemRepository.live,
            },
            { provide: AttentionService, useClass: AttentionService.live },
            {
                provide: AttentionInboxService,
                useClass: AttentionInboxService.live,
            },
            { provide: InboxService, useClass: InboxService.live },
            { provide: IncidentRepository, useClass: IncidentRepository.live },
            { provide: IncidentService, useClass: IncidentService.live },
            {
                provide: IncidentPostmortemRepository,
                useClass: IncidentPostmortemRepository.live,
            },
            {
                provide: IncidentPostmortemService,
                useClass: IncidentPostmortemService.live,
            },
        ],
        exports: [
            IncidentService,
            IncidentRepository,
            AttentionClientsPort,
            IncidentPostmortemRepository,
            IncidentPostmortemService,
        ],
    },
    ServiceClients,
    PlatformSecret
) {}
