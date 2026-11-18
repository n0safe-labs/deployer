import { Effect, type Context } from 'effect'
import z from 'zod/v4'

import type { CoreDomainEventEnvelope } from '@deployer/contracts-entities'
import { DockerEngine, type DockerEngineShape } from '@deployer/docker'
import { DatabasePort } from '@deployer/shared/core/modules/database/storage'
import type { EventConsumerRegistryShape } from '@deployer/shared/core/modules/events/consumers/event-consumer-registry'
import {
    TraefikRepository,
    type TraefikRepositoryShape,
} from '@deployer/shared/core/modules/traefik/repositories/traefik.repository'

import type {
    ServiceTeardownShape,
    TeardownScope,
} from '../services/service-teardown.service'

export const SERVICE_DELETION_CONSUMER_NAME = 'runtime.service-deletion'

/**
 * The project tier's delete payloads. `service.deleted` is emitted per row of
 * the deleted subtree, so each event tears down exactly one service.
 */
const serviceDeletedPayloadSchema = z.object({
    serviceId: z.uuid(),
    projectId: z.uuid().optional(),
    /** Operator choice on the confirmation screen; absent means keep. */
    volumes: z.enum(['keep', 'delete']).optional(),
})

const projectDeletedPayloadSchema = z.object({
    projectId: z.uuid(),
})

/** The scope an event asks for; `null` for every other topic on the bus. */
function teardownScopeFromEvent(
    event: CoreDomainEventEnvelope
): TeardownScope | null {
    if (event.eventType === 'service.deleted') {
        const parsed = serviceDeletedPayloadSchema.safeParse(event.payload)
        return parsed.success
            ? {
                  kind: 'service',
                  serviceId: parsed.data.serviceId,
                  volumes: parsed.data.volumes,
              }
            : null
    }
    if (event.eventType === 'project.deleted') {
        const parsed = projectDeletedPayloadSchema.safeParse(event.payload)
        return parsed.success
            ? { kind: 'project', projectId: parsed.data.projectId }
            : null
    }
    return null
}

/**
 * Subscribes the deploy-side teardown to `service.deleted` / `project.deleted`
 * (DEPLOY-079). The handler is idempotent because the outbox is at-least-once
 * and retries a row whose consumers failed; a repeat finds no resource left.
 */
export function registerServiceDeletionConsumer(
    consumers: EventConsumerRegistryShape,
    teardown: ServiceTeardownShape,
    docker: DockerEngineShape,
    traefik: TraefikRepositoryShape,
    database: Context.Service.Shape<typeof DatabasePort>
): Effect.Effect<void, unknown> {
    return consumers.register({
        name: SERVICE_DELETION_CONSUMER_NAME,
        handle: (event: CoreDomainEventEnvelope) => {
            const scope = teardownScopeFromEvent(event)
            if (scope === null) return Effect.void
            return teardown
                .teardown(scope)
                .pipe(
                    Effect.asVoid,
                    Effect.provideService(DockerEngine, docker),
                    Effect.provideService(TraefikRepository, traefik),
                    Effect.provideService(DatabasePort, database)
                )
        },
    })
}
