import { Effect } from 'effect'
import { describe, expect, it } from 'vitest'

import type { WorkloadPrincipal } from '@deployer/effect-unix'

import { MeshNoReplica } from '../../mesh/mesh.errors'
import {
    MeshDirectoryRepository,
    type MeshDirectoryRepositoryShape,
} from '../../mesh/repositories/directory.repository'
import type { ReplicaRecord } from '../../mesh/rules/replica-record'
import {
    MeshDirectory,
    type MeshDirectoryShape,
} from '../../mesh/services/directory/directory.service'
import {
    MeshClock,
    type MeshClockShape,
} from '../../mesh/services/mesh-clock.service'
import { NodeIdentity } from '../../mesh/services/node-identity.service'

import { RuntimeService } from './runtime.service'

const FIXED_NOW = 1_700_000_000_000
const FAR_FUTURE = 4_102_444_800_000

const replica = (overrides: Partial<ReplicaRecord> = {}): ReplicaRecord => ({
    service: 'api',
    replicaId: 'api-1',
    nodeId: 'node-a',
    address: 'http://api-1',
    load: 0.2,
    keys: [],
    generation: 1,
    expiresAt: FAR_FUTURE,
    ...overrides,
})

/**
 * A plain-shape `MeshDirectory` fake: only `snapshot` and `resolve` carry
 * behaviour (the two `RuntimeService` actually calls); the rest are typed
 * stubs returning inert values. `resolve` mirrors the real directory's
 * least-loaded choice so the endpoint `RuntimeService` reports is the
 * load leader's address.
 */
function fakeDirectory(records: readonly ReplicaRecord[]): MeshDirectoryShape {
    return {
        register: (registration) =>
            Effect.succeed({
                service: registration.service,
                replicaId: registration.replicaId,
                nodeId: 'node-a',
                address: registration.address,
                load: registration.load,
                keys: registration.keys,
                generation: 1,
                expiresAt: FIXED_NOW + registration.ttlMs,
            }),
        unregister: () => Effect.succeed(false),
        get: () => Effect.succeed(undefined),
        snapshot: () => Effect.succeed(records),
        merge: () => Effect.succeed(0),
        resolve: (query) => {
            const matching = records.filter(
                (record) => record.service === query.service
            )
            const best = matching.reduce<ReplicaRecord | undefined>(
                (current, candidate) =>
                    current === undefined ||
                    candidate.load < current.load ||
                    (candidate.load === current.load &&
                        candidate.replicaId < current.replicaId)
                        ? candidate
                        : current,
                undefined
            )
            return best === undefined
                ? Effect.fail(new MeshNoReplica({ service: query.service }))
                : Effect.succeed({
                      replica: best,
                      reason: 'least-loaded' as const,
                  })
        },
    }
}

/**
 * The repository fake is never called by the fake directory; it exists only
 * because `resolve`/`list` carry it in their requirement channel.
 */
const fakeRepository = (
    records: readonly ReplicaRecord[] = []
): MeshDirectoryRepositoryShape => ({
    upsert: () => Effect.succeed(true),
    remove: () => Effect.succeed(false),
    get: () => Effect.succeed(undefined),
    snapshot: () => Effect.succeed(records),
})

const fakeClock: MeshClockShape = { now: () => FIXED_NOW }

/** Provides all four requirements `resolve`/`list` declare. */
const run = <A, E>(
    records: readonly ReplicaRecord[],
    effect: Effect.Effect<
        A,
        E,
        MeshDirectory | MeshDirectoryRepository | NodeIdentity | MeshClock
    >
) =>
    Effect.runPromise(
        effect.pipe(
            Effect.provideService(MeshDirectory, fakeDirectory(records)),
            Effect.provideService(
                MeshDirectoryRepository,
                fakeRepository(records)
            ),
            Effect.provideService(NodeIdentity, { nodeId: 'node-a' }),
            Effect.provideService(MeshClock, fakeClock)
        )
    )

const principal: WorkloadPrincipal = {
    workloadId: 'wl-1',
    serviceId: 'api',
    deploymentId: 'dep-1',
    projectId: 'proj-1',
    environment: 'production',
    node: 'node-a',
    scopes: ['identity', 'discovery'],
    expiresAt: FAR_FUTURE,
}

describe('RuntimeService', () => {
    it('answers info with the protocol constants and features', async () => {
        await expect(
            Effect.runPromise(new RuntimeService.live().info())
        ).resolves.toEqual({
            protocolVersion: 1,
            minProtocolVersion: 1,
            maxProtocolVersion: 1,
            features: ['identity', 'discovery'],
        })
    })

    it('maps the principal to whoami and adds the protocol version', async () => {
        const whoami = await Effect.runPromise(
            new RuntimeService.live().whoami(principal)
        )

        expect(whoami).toEqual({
            workloadId: 'wl-1',
            serviceId: 'api',
            deploymentId: 'dep-1',
            projectId: 'proj-1',
            environment: 'production',
            node: 'node-a',
            scopes: ['identity', 'discovery'],
            protocolVersion: 1,
        })
        // Scopes are copied, not aliased.
        expect(whoami.scopes).not.toBe(principal.scopes)
    })

    it('resolves a service to the least-loaded replica and counts its replicas', async () => {
        const records = [
            replica({ replicaId: 'api-1', address: 'http://api-1', load: 0.5 }),
            replica({ replicaId: 'api-2', address: 'http://api-2', load: 0.2 }),
            replica({
                service: 'worker',
                replicaId: 'worker-1',
                address: 'http://worker-1',
                load: 0.1,
            }),
        ]

        await expect(
            run(records, new RuntimeService.live().resolve('api'))
        ).resolves.toEqual({
            name: 'api',
            endpoint: 'http://api-2',
            healthy: true,
            replicas: 2,
            deploymentId: null,
        })
    })

    it('fails with MeshNoReplica for an unknown service', async () => {
        const records = [replica()]

        const error = await run(
            records,
            Effect.flip(new RuntimeService.live().resolve('nope'))
        )

        expect(error).toBeInstanceOf(MeshNoReplica)
        expect(error.service).toBe('nope')
    })

    it('lists services grouped by name, sorted, with the least-loaded endpoint', async () => {
        const records = [
            replica({
                service: 'worker',
                replicaId: 'worker-1',
                address: 'http://worker-1',
                load: 0.1,
            }),
            replica({ replicaId: 'api-1', address: 'http://api-1', load: 0.5 }),
            replica({ replicaId: 'api-2', address: 'http://api-2', load: 0.2 }),
        ]

        await expect(
            run(records, new RuntimeService.live().list())
        ).resolves.toEqual({
            services: [
                {
                    name: 'api',
                    endpoint: 'http://api-2',
                    healthy: true,
                    replicas: 2,
                    deploymentId: null,
                },
                {
                    name: 'worker',
                    endpoint: 'http://worker-1',
                    healthy: true,
                    replicas: 1,
                    deploymentId: null,
                },
            ],
        })
    })

    it('breaks a load tie in list by the lowest replica id', async () => {
        const records = [
            replica({
                service: 'tied',
                replicaId: 'tied-b',
                address: 'http://tied-b',
                load: 0.3,
            }),
            replica({
                service: 'tied',
                replicaId: 'tied-a',
                address: 'http://tied-a',
                load: 0.3,
            }),
        ]

        await expect(
            run(records, new RuntimeService.live().list())
        ).resolves.toEqual({
            services: [
                {
                    name: 'tied',
                    endpoint: 'http://tied-a',
                    healthy: true,
                    replicas: 2,
                    deploymentId: null,
                },
            ],
        })
    })
})
