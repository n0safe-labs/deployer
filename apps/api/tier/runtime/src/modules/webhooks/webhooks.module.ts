import { Effect, type Context } from 'effect'

import {
    createModuleContext,
    effectHostProvider,
    serviceLifecycle,
} from '@deployer/nest-effect'
import { DatabaseModule } from '@deployer/shared/core/modules/database/database.module'
import {
    DatabasePort,
    type DatabaseShape,
} from '@deployer/shared/core/modules/database/storage'
import { EventConsumerRegistry } from '@deployer/shared/core/modules/events/consumers/event-consumer-registry'
import type { EventConsumerRegistryShape } from '@deployer/shared/core/modules/events/consumers/event-consumer-registry'
import { EventsModule } from '@deployer/shared/core/modules/events/events.module'
import { isWorkerProcess } from '@deployer/shared/server'

import { WebhooksController } from './controllers/webhooks.controller'
import {
    registerWebhookEventConsumer,
    WEBHOOK_EVENT_CONSUMER_NAME,
} from './webhooks.consumer'
import { WebhookDispatcher } from './webhooks.dispatcher'
import { WebhookRepository } from './webhooks.repository'
import { WebhookService } from './webhooks.service'

/** The registration handle that keeps the consumer alive for the process. */
const WEBHOOK_EVENT_CONSUMER = Symbol('runtime:webhook-event-consumer')

/**
 * Outbound webhooks (FEAT-082).
 *
 * The module owns exactly three things: the subscription/ledger repository, the
 * delivery engine (a lifecycle service, so its loop is forked and interrupted by
 * the Effect host), and the outbox consumer registration. The event bus is the
 * shared `EventsModule`; there is no second event source.
 *
 * `WEBHOOK_EVENT_CONSUMER` is a factory rather than a provider class on purpose:
 * registration happens at module construction, the same point the audit and
 * service-deletion consumers register, and the returned handle is what Nest
 * keeps.
 */
export class WebhooksModule extends createModuleContext({
    imports: [DatabaseModule, EventsModule],
    controllers: [WebhooksController],
    providers: [
        effectHostProvider(),
        {
            provide: WebhookRepository,
            useFactory: (database: DatabaseShape) =>
                new WebhookRepository(database),
            inject: [DatabasePort],
        },
        {
            provide: WebhookDispatcher,
            useFactory: (store: WebhookRepository) =>
                new WebhookDispatcher.live(store),
            inject: [WebhookRepository],
        },
        // Webhook delivery dispatch lifecycle runs only in the standalone runtime worker;
        // the event consumer below stays in both processes so API records delivery rows.
        ...(isWorkerProcess('execution')
            ? [serviceLifecycle(WebhookDispatcher)]
            : []),
        {
            provide: WebhookService,
            useFactory: (
                store: WebhookRepository,
                dispatcher: Context.Service.Shape<typeof WebhookDispatcher>
            ) => new WebhookService.live(store, dispatcher),
            inject: [WebhookRepository, WebhookDispatcher],
        },
        {
            provide: WEBHOOK_EVENT_CONSUMER,
            useFactory: (
                consumers: EventConsumerRegistryShape,
                dispatcher: Context.Service.Shape<typeof WebhookDispatcher>
            ) => {
                Effect.runSync(
                    registerWebhookEventConsumer(consumers, dispatcher)
                )
                return { name: WEBHOOK_EVENT_CONSUMER_NAME }
            },
            inject: [EventConsumerRegistry, WebhookDispatcher],
        },
    ],
    exports: [WebhookService],
}) {}
