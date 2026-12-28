import { Effect } from 'effect'

import { createModuleContext } from '@deployer/nest-effect'
import { DatabasePort } from '@deployer/shared/core/modules/database/storage'
import { EventConsumerRegistry } from '@deployer/shared/core/modules/events/consumers/event-consumer-registry'
import { EventsModule } from '@deployer/shared/core/modules/events/events.module'

import { AttentionInternalController } from './controllers/attention-internal.controller'
import { AttentionItemRepository } from './repositories/attention-item.repository'
import {
    ATTENTION_CONSUMER_NAME,
    AttentionInboxConsumer,
} from './services/attention-inbox/attention-inbox.consumer'

import type { EventConsumerRegistryShape } from '@deployer/shared/core/modules/events/consumers/event-consumer-registry'
import type { Context } from 'effect'
import type { AttentionInboxConsumerShape } from './services/attention-inbox/attention-inbox.consumer'
import type { AttentionItemRepositoryShape } from './repositories/attention-item.repository'

const attentionInboxConsumerRegistration = Symbol(
    'identity/AttentionInboxConsumerRegistration'
)

/** Identity owns `attention_items` and consumes outbox events into the inbox. */
export class AttentionDomainModule extends createModuleContext(
    {
        imports: [EventsModule],
        controllers: [AttentionInternalController],
        providers: [
            {
                provide: AttentionItemRepository,
                useClass: AttentionItemRepository.live,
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
        ],
    },
    DatabasePort
) {}
