import { Effect } from 'effect'

import { createModuleContext } from '@deployer/nest-effect'
import { PlatformSecret } from '@deployer/shared/core/modules/auth/orpc/secrets'
import { DatabasePort } from '@deployer/shared/core/modules/database/storage'

import { ServiceClientRegistry } from '@/clients/service-registry'
import {
    EventConsumerRegistry,
    type EventConsumerRegistryShape,
} from '@/core/modules/events/consumers/event-consumer-registry'
import { EventsModule } from '@/core/modules/events/events.module'

import { AttentionClientsPort } from '../attention/attention.clients.port'
import { AttentionItemRepository } from '../attention/repositories/attention-item.repository'
import { AttentionService } from '../attention/services/attention/attention.service'
import {
    ATTENTION_CONSUMER_NAME,
    AttentionInboxConsumer,
} from '../attention/services/attention-inbox/attention-inbox.consumer'
import { AttentionInboxService } from '../attention/services/attention-inbox/attention-inbox.service'
import { AttentionStateService } from '../attention/services/attention-state/attention-state.service'

import { InboxController } from './controllers/inbox.controller'
import { IncidentPostmortemController } from './controllers/incident-postmortem.controller'
import { IncidentController } from './controllers/incident.controller'
import { IncidentPostmortemRepository } from './repositories/incident-postmortem.repository'
import { IncidentRepository } from './repositories/incident.repository'
import { InboxService } from './services/inbox/inbox.service'
import { IncidentService } from './services/incident/incident.service'
import { IncidentPostmortemService } from './services/incident-postmortem/incident-postmortem.service'

import type { AttentionItemRepositoryShape } from '../attention/repositories/attention-item.repository'
import type { AttentionInboxConsumerShape } from '../attention/services/attention-inbox/attention-inbox.consumer'
import type { Context } from 'effect'

/** The registration handle; the provider exists to run at boot, not to be injected. */
const attentionInboxConsumerRegistration = Symbol(
    'bff/AttentionInboxConsumerRegistration'
)

/**
 * Inbox: the operations inbox, the incident ledger and approval decisions.
 *
 * ── WHY THE ATTENTION PROVIDERS ARE DECLARED AGAIN HERE ─────────────────────
 * Same reason as `BoardModule`: visibility follows Nest, so importing a service from a sibling
 * would also mean exporting its collaborators. The inbox is the module that owns the persisted
 * rows and the outbox consumer; the Board still reads the legacy shape, which now stores its
 * state in the same table, so the two screens cannot disagree about seen/snooze/dismiss.
 *
 * ── WHY `EventsModule` IS IMPORTED EXPLICITLY ──────────────────────────────
 * The registry is global in the running app (the reachability graph already pulls it in), but
 * a module that registers a consumer must be assemblable on its own. Naming the import states
 * the dependency instead of relying on a sibling's graph, and Nest deduplicates the module.
 *
 * ── WHY THE CONSUMER REGISTRATION IS A PROVIDER ────────────────────────────
 * Nest builds providers at bootstrap, which is the only point early enough: a consumer that
 * registered on the first request would miss every event dispatched before it. The factory
 * binds the repository into `handle`, so the consumer yields the same instance the screens use.
 */
export class InboxModule extends createModuleContext(
    {
        imports: [EventsModule],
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
            {
                provide: AttentionInboxConsumer,
                useClass: AttentionInboxConsumer.live,
            },
            {
                provide: attentionInboxConsumerRegistration,
                useFactory: (
                    consumer: AttentionInboxConsumerShape,
                    repository: AttentionItemRepositoryShape,
                    consumers: EventConsumerRegistryShape,
                    database: Context.Service.Shape<typeof DatabasePort>
                ) => {
                    Effect.runSync(
                        consumers.register({
                            name: ATTENTION_CONSUMER_NAME,
                            handle: (event) =>
                                consumer
                                    .handle(event)
                                    .pipe(
                                        Effect.provideService(
                                            AttentionItemRepository,
                                            repository
                                        ),
                                        Effect.provideService(
                                            DatabasePort,
                                            database
                                        )
                                    ),
                        })
                    )
                    return { name: ATTENTION_CONSUMER_NAME }
                },
                inject: [
                    AttentionInboxConsumer,
                    AttentionItemRepository,
                    EventConsumerRegistry,
                    DatabasePort,
                ],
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
    DatabasePort,
    PlatformSecret
) {}
