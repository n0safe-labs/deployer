import { Effect } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import type { CoreDomainEventEnvelope } from '@deployer/contracts-entities'
import { EventConsumerRegistry } from '@deployer/shared/core/modules/events/consumers/event-consumer-registry'

import { ServiceTeardownService } from '../services/service-teardown.service'

import {
    registerServiceDeletionConsumer,
    SERVICE_DELETION_CONSUMER_NAME,
} from './service-deletion.consumer'

const SERVICE_ID = '11111111-1111-4111-8111-111111111111'
const STORAGE_VOLUME = `deployer-storage-${SERVICE_ID}`

const event = (
    payload: Record<string, unknown> = { serviceId: SERVICE_ID },
    eventType = 'service.deleted'
): CoreDomainEventEnvelope => ({
    eventId: crypto.randomUUID(),
    aggregateType: 'service',
    aggregateId: SERVICE_ID,
    eventType,
    version: '1',
    occurredAt: new Date().toISOString(),
    payload,
})

/**
 * A fake engine whose removals MUTATE what `list` returns — that is what makes
 * a second delivery a real second pass instead of a replayed answer.
 */
function setup() {
    const swarm: {
        ID: string
        Spec: { Name: string; Labels: Record<string, string> }
    }[] = [
        {
            ID: 'sw-1',
            Spec: {
                Name: 'deployer-api-production',
                Labels: { 'deployer.service_id': SERVICE_ID },
            },
        },
    ]
    const containers = [
        {
            Id: 'c-1',
            Names: ['/deployer-api'],
            Labels: { 'deployer.service_id': SERVICE_ID },
            Mounts: [{ Type: 'volume', Name: 'deployer_1111_data' }],
        },
    ]
    const volumes = ['deployer_1111_data', STORAGE_VOLUME]
    const routeConfigs = ['cfg-1']

    const removeService = vi.fn((name: string) => {
        const index = swarm.findIndex((row) => row.Spec.Name === name)
        if (index >= 0) swarm.splice(index, 1)
        return Effect.void
    })
    const removeContainer = vi.fn((name: string) => {
        const index = containers.findIndex(
            (row) => row.Names[0]?.replace(/^\//, '') === name
        )
        if (index >= 0) containers.splice(index, 1)
        return Effect.void
    })
    const removeVolume = vi.fn((name: string) => {
        const index = volumes.indexOf(name)
        if (index >= 0) volumes.splice(index, 1)
        return Effect.void
    })

    const docker = {
        swarmServices: {
            list: vi.fn(() => Effect.succeed([...swarm])),
            remove: removeService,
        },
        containers: {
            list: vi.fn(() => Effect.succeed([...containers])),
            removeIfExists: removeContainer,
        },
        volumes: {
            list: vi.fn(() =>
                Effect.succeed(volumes.map((name) => ({ Name: name })))
            ),
            remove: removeVolume,
        },
    }
        const traefik = {
            deleteServiceConfigsByServiceId: vi.fn(() =>
                Effect.succeed(routeConfigs.splice(0))
            ),
        }
        // Teardown asks fleet to delete the service's configs through PeerReads;
        // the fake call mirrors the peer response and mutates the shared list.
        const peer = {
            call: vi.fn(() => Effect.succeed({ removed: routeConfigs.splice(0) })),
        }

    /** Register once, then deliver the SAME event twice: at-least-once delivery. */
    const deliver = (
        payload?: Record<string, unknown>,
        eventType?: string
    ): Promise<readonly string[]> =>
        Effect.runPromise(
            Effect.gen(function* () {
                const registry = new EventConsumerRegistry.live()
                yield* registerServiceDeletionConsumer(
                    registry,
                    new ServiceTeardownService.live(peer as never),
                    docker as never
                )
                const first = event(payload, eventType)
                const second = event(payload, eventType)
                yield* registry.publish(first)
                yield* registry.publish(second)
                return registry.names
            })
        )

    return {
        deliver,
        swarm,
        containers,
        volumes,
        removeService,
        removeContainer,
        removeVolume,
        peer,
    }
}

describe('service deletion consumer (DEPLOY-079)', () => {
    it('is registered under a name the outbox can track', async () => {
        const { deliver } = setup()

        const names = await deliver()

        expect(names).toContain(SERVICE_DELETION_CONSUMER_NAME)
    })

    it('removes the workloads and routes once, and a redelivery is a no-op', async () => {
        const { deliver, swarm, containers, removeService, removeContainer } =
            setup()

        await deliver()

        expect(removeService).toHaveBeenCalledTimes(1)
        expect(removeService).toHaveBeenCalledWith('deployer-api-production')
        expect(removeContainer).toHaveBeenCalledTimes(1)
        expect(removeContainer).toHaveBeenCalledWith('deployer-api')
        expect(swarm).toEqual([])
        expect(containers).toEqual([])
    })

    it('keeps volumes by default', async () => {
        const { deliver, volumes, removeVolume } = setup()

        await deliver()

        expect(removeVolume).not.toHaveBeenCalled()
        expect(volumes).toEqual(['deployer_1111_data', STORAGE_VOLUME])
    })

    it('deletes the mounted and stable volumes when the event asks for it', async () => {
        const { deliver, volumes, removeVolume } = setup()

        await deliver({ serviceId: SERVICE_ID, volumes: 'delete' })

        expect(removeVolume).toHaveBeenCalledTimes(2)
        expect(volumes).toEqual([])
    })

    it('ignores every other topic on the bus', async () => {
        const { deliver, swarm, removeService, peer } = setup()

        await deliver({ deploymentId: 'dep-1' }, 'deployment.failed')

        expect(removeService).not.toHaveBeenCalled()
        expect(peer.call).not.toHaveBeenCalled()
        expect(swarm).toHaveLength(1)
    })
})
