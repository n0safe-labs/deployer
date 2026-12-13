/**
 * Events Module — Public API
 *
 * The RxJS event services (`./base`), and the repositories, outbox and sync service that depend on
 * API-specific Drizzle schemas.
 */

export * from './events.module'

export {
    BaseEventService,
    BASE_EVENT_SERVICE_SYMBOL,
    BasePooledEventService,
    AbstractDomainEventStreamService,
    CoreEventStreamPoolService,
} from './base/index'
export { EventContractBuilder, contractBuilder } from '@deployer/events'
export type {
    EventContract,
    EventContracts,
    EventInput,
    EventOutput,
} from '@deployer/events'

// Local files (stay in API due to DB schema coupling)
export * from './services/core-event-sync.service'
export * from './repositories/core-event-stream.repository'
export * from './outbox/local-event-outbox-dispatcher.service'
export {
    EventConsumerRegistry,
    EventConsumerAlreadyRegistered,
    EventConsumerFailed,
    type EventConsumer,
    type EventConsumerRegistryShape,
} from './consumers/event-consumer-registry'
export {
    EventConsumerCursorRepository,
    DEFAULT_CONSUMER_STREAM,
    type AdvanceCursorInput,
    type CursorPosition,
    type CursorState,
    type DeadLetterInput,
    type EventConsumerCursor,
    type EventConsumerCursorRepositoryShape,
    type EventConsumerDeadLetter,
    type EventConsumerLag,
    type RecordFailureInput,
} from './consumers/event-consumer-cursor.repository'
export {
    OutboxConsumerCatchUp,
    MAX_DELIVERY_ATTEMPTS,
    type OutboxCatchUpSummary,
    type OutboxConsumerCatchUpShape,
    type ReplayConsumerInput,
} from './consumers/outbox-consumer-catch-up.service'
export {
    PostgresEventBus,
    DOMAIN_EVENT_CHANNEL,
    type PostgresEventBusShape,
} from './bus/postgres-event-bus.service'
export {
    OutboxEventBridge,
    type OutboxEventBridgeShape,
} from './bus/outbox-event-bridge.service'
