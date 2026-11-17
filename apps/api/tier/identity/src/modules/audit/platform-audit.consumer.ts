import { Effect } from 'effect'

import { systemRequest } from '@n0safe-labs/effect-core'
import { HttpRequest } from '@n0safe-labs/effect-core'

import type { CoreDomainEventEnvelope } from '@deployer/contracts-entities'
import type { EventConsumerRegistryShape } from '@deployer/shared/core/modules/events/consumers/event-consumer-registry'

import type { DatabaseShape } from '@identity/core/database/database.port'
import { DatabasePort } from '@identity/core/database/database.port'

import { platformAuditEventFromDomainEvent } from './platform-audit-events'

import type { AuditServiceShape } from './audit.service'

export const PLATFORM_AUDIT_CONSUMER_NAME = 'audit.platform-events'

/**
 * Subscribes the audit writer to the event bus (`OBS-073`).
 *
 * The consumer writes with the system request: an event is produced by a worker, not by
 * the caller's HTTP request, so there is no client address to record. `AuditService.record`
 * already swallows its own write failures, so a broken audit must not block the events
 * that follow it.
 */
export function registerPlatformAuditConsumer(
    consumers: EventConsumerRegistryShape,
    audit: AuditServiceShape,
    database: DatabaseShape
): Effect.Effect<void, unknown> {
    return consumers.register({
        name: PLATFORM_AUDIT_CONSUMER_NAME,
        handle: (event: CoreDomainEventEnvelope) => {
            const row = platformAuditEventFromDomainEvent(event)
            if (row === null) return Effect.void
            return audit
                .record(row)
                .pipe(
                    Effect.provideService(HttpRequest, systemRequest),
                    Effect.provideService(DatabasePort, database)
                )
        },
    })
}
