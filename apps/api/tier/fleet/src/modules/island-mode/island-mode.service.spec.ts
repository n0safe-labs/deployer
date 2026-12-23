import { randomUUID } from 'node:crypto'

import { Effect } from 'effect'
import { describe, expect, it } from 'vitest'

import {
    ISLAND_LAST_GOOD_MANUAL_PATH,
    ISLAND_MODE_DEFAULT_LANE,
    type IslandLastGoodIngressDocument,
    type IslandLastGoodIngressStatus,
} from '@deployer/fleet-contracts/modules/island-mode/schemas'
import type {
    IslandModeTransitionInsert,
    IslandModeTransitionRow,
} from '@deployer/schema/global/fleet/island-mode'

import {
    IslandLastGoodIngressUnavailable,
    IslandModeRefusal,
    IslandStatusUnavailable,
    IslandTransitionPersistFailed,
} from './island-mode.errors'
import {
    IslandClockPort,
    IslandLastGoodIngressPort,
    IslandReachabilityPort,
    IslandRosterPort,
    IslandTransitionRepository,
    type IslandLastGoodIngressPortShape,
    type IslandLastGoodIngressReadResult,
    type IslandRosterSnapshot,
    type IslandTransitionRepositoryShape,
} from './island-mode.ports'
import { islandIngressContentHash } from './island-mode.rules'
import { IslandMode } from './island-mode.service'

const NOW = Date.parse('2026-12-16T12:00:00.000Z')
const ORG = 'org-1'
const NODE = 'node-1'

type World = {
    roster: IslandRosterSnapshot
    reachable: string[]
    rows: IslandModeTransitionRow[]
    recordCalls: number
    failRecord: boolean
    failRoster: boolean
    failLastGoodRead: boolean
    failLastGoodStatus: boolean
    rawStatus: Map<string, unknown>
    corruptLanes: Set<string>
    lastGood: Map<string, IslandLastGoodIngressDocument>
    nowMs: number
}

function absentStatus(lane: string): IslandLastGoodIngressStatus {
    return {
        lane,
        presence: 'absent',
        freshness: 'unknown',
        savedAt: null,
        contentHash: null,
        source: null,
        generation: null,
        reason: `No last-good ingress is cached for lane '${lane}'.`,
    }
}

function corruptStatus(lane: string): IslandLastGoodIngressStatus {
    return {
        lane,
        presence: 'corrupt',
        freshness: 'unknown',
        savedAt: null,
        contentHash: null,
        source: null,
        generation: null,
        reason: 'Stored last-good ingress JSON is corrupt.',
    }
}

function presentStatus(
    document: IslandLastGoodIngressDocument
): IslandLastGoodIngressStatus {
    return {
        lane: document.lane,
        presence: 'present',
        freshness: 'fresh',
        savedAt: document.savedAt,
        contentHash: document.contentHash,
        source: document.source,
        generation: document.generation,
        reason: null,
    }
}

function makeWorld(options: Partial<World> = {}) {
    const world: World = {
        roster: {
            peerIds: ['node-1', 'node-2', 'node-3'],
            peerLastSeen: {
                'node-1': NOW,
                'node-2': NOW,
                'node-3': NOW,
            },
            quorumRequired: 2,
        },
        reachable: ['node-1', 'node-2', 'node-3'],
        rows: [],
        recordCalls: 0,
        failRecord: false,
        failRoster: false,
        failLastGoodRead: false,
        failLastGoodStatus: false,
        rawStatus: new Map(),
        corruptLanes: new Set(),
        lastGood: new Map(),
        nowMs: NOW,
        ...options,
    }

    const repository: IslandTransitionRepositoryShape = {
        record: (
            values: IslandModeTransitionInsert
        ): ReturnType<IslandTransitionRepositoryShape['record']> =>
            Effect.suspend(() => {
                world.recordCalls += 1
                if (world.failRecord) {
                    return Effect.fail(new Error('transition ledger down'))
                }
                const observedRaw = values.observedAt
                const observedAt =
                    observedRaw instanceof Date
                        ? observedRaw
                        : typeof observedRaw === 'string'
                          ? new Date(observedRaw)
                          : new Date(world.nowMs)
                const row: IslandModeTransitionRow = {
                    id: randomUUID(),
                    organizationId: values.organizationId,
                    nodeId: values.nodeId,
                    state: values.state,
                    previousState: values.previousState ?? null,
                    rosterPeerCount: values.rosterPeerCount,
                    reachablePeerCount: values.reachablePeerCount,
                    quorumRequired: values.quorumRequired ?? null,
                    reason: values.reason,
                    details: values.details ?? {},
                    observedAt,
                    createdAt: new Date(world.nowMs),
                }
                world.rows.push(row)
                return Effect.succeed(row)
            }),
        latestForNode: (organizationId, nodeId) =>
            Effect.sync(
                () =>
                    world.rows
                        .filter(
                            (row) =>
                                row.organizationId === organizationId &&
                                row.nodeId === nodeId
                        )
                        .at(-1) ?? null
            ),
        listRecent: (organizationId, nodeId, limit) =>
            Effect.sync(() =>
                world.rows
                    .filter(
                        (row) =>
                            row.organizationId === organizationId &&
                            row.nodeId === nodeId
                    )
                    .slice(-limit)
                    .reverse()
            ),
    }

    const lastGoodPort: IslandLastGoodIngressPortShape = {
        read: (lane): Effect.Effect<IslandLastGoodIngressReadResult> =>
            Effect.suspend(() => {
                if (world.failLastGoodRead) {
                    return Effect.fail(
                        new Error('last-good ingress store unreachable')
                    )
                }
                return Effect.sync((): IslandLastGoodIngressReadResult => {
                    if (world.corruptLanes.has(lane)) {
                        return {
                            status: corruptStatus(lane),
                            document: null,
                        }
                    }
                    const document = world.lastGood.get(lane)
                    if (document === undefined) {
                        return {
                            status: absentStatus(lane),
                            document: null,
                        }
                    }
                    return {
                        status: presentStatus(document),
                        document,
                    }
                })
            }),
        write: (document) =>
            Effect.sync(() => {
                world.lastGood.set(document.lane, document)
            }),
        status: (lane) =>
            Effect.suspend(() => {
                if (world.failLastGoodStatus) {
                    return Effect.fail(
                        new Error('last-good ingress status store unreachable')
                    )
                }
                return Effect.sync((): IslandLastGoodIngressStatus => {
                    if (world.rawStatus.has(lane)) {
                        return world.rawStatus.get(
                            lane
                        ) as IslandLastGoodIngressStatus
                    }
                    if (world.corruptLanes.has(lane)) return corruptStatus(lane)
                    const document = world.lastGood.get(lane)
                    return document === undefined
                        ? absentStatus(lane)
                        : presentStatus(document)
                })
            }),
    }

    const service = new IslandMode.live({
        staleAfterMs: 60_000,
        lastGoodMaxAgeMs: 60_000,
    })
    const provide = <A, E>(effect: Effect.Effect<A, E, any>) =>
        effect.pipe(
            Effect.provideService(IslandRosterPort, {
                roster: () =>
                    world.failRoster
                        ? Effect.fail(new Error('roster unavailable'))
                        : Effect.succeed(world.roster),
            }),
            Effect.provideService(IslandReachabilityPort, {
                reachablePeerIds: () => Effect.succeed([...world.reachable]),
            }),
            Effect.provideService(IslandTransitionRepository, repository),
            Effect.provideService(IslandClockPort, {
                now: () => Effect.succeed(new Date(world.nowMs)),
            }),
            Effect.provideService(IslandLastGoodIngressPort, lastGoodPort)
        ) as Effect.Effect<A, E>
    const run = <A, E>(effect: Effect.Effect<A, E, any>) =>
        Effect.runPromise(provide(effect))
    const fail = <A, E>(effect: Effect.Effect<A, E, any>) =>
        Effect.runPromise(Effect.flip(provide(effect)))

    return { world, service, run, fail }
}

describe('IslandMode service', () => {
    it('persists a transition only when the detected state changes', async () => {
        const { world, service, run } = makeWorld()
        const input = { organizationId: ORG, nodeId: NODE }

        const first = await run(service.status(input))
        expect(first).toMatchObject({
            state: 'connected',
            rosterCount: 3,
            reachableCount: 3,
            quorumRequired: 2,
            partition: 'none',
            persistedTransition: true,
        })
        expect(world.rows).toHaveLength(1)
        expect(world.rows[0]).toMatchObject({
            state: 'connected',
            previousState: null,
            rosterPeerCount: 3,
            reachablePeerCount: 3,
            organizationId: ORG,
            nodeId: NODE,
        })
        expect(world.rows[0]?.details).toMatchObject({ partition: 'none' })

        const repeated = await run(service.status(input))
        expect(repeated.persistedTransition).toBe(false)
        expect(world.recordCalls).toBe(1)
        expect(world.rows).toHaveLength(1)

        world.reachable = ['node-1']
        const islanded = await run(service.status(input))
        expect(islanded.state).toBe('islanded')
        expect(islanded.partition).toBe('quorum_lost')
        expect(islanded.persistedTransition).toBe(true)
        expect(world.rows).toHaveLength(2)
        expect(world.rows[1]).toMatchObject({
            state: 'islanded',
            previousState: 'connected',
            reachablePeerCount: 1,
        })

        world.roster = {
            peerIds: [],
            peerLastSeen: {},
            quorumRequired: null,
        }
        world.reachable = []
        const unknown = await run(service.status(input))
        expect(unknown.state).toBe('unknown')
        expect(unknown.persistedTransition).toBe(false)
        expect(world.rows).toHaveLength(2)
    })

    it('fails with typed errors when roster read or transition persistence fails', async () => {
        const rosterDown = makeWorld({ failRoster: true })
        const rosterError = await rosterDown.fail(
            rosterDown.service.status({ organizationId: ORG, nodeId: NODE })
        )
        expect(rosterError).toBeInstanceOf(IslandStatusUnavailable)
        expect(rosterError).toMatchObject({
            dependency: 'swarm-roster',
        })

        const ledgerDown = makeWorld({ failRecord: true })
        const persistError = await ledgerDown.fail(
            ledgerDown.service.status({ organizationId: ORG, nodeId: NODE })
        )
        expect(persistError).toBeInstanceOf(IslandTransitionPersistFailed)
    })

    it('allows mutations when connected, blocks islanded with a typed refusal and manual path', async () => {
        const { world, service, run, fail } = makeWorld()
        const connected = await run(
            service.assertSwarmMutationAllowed({
                organizationId: ORG,
                nodeId: NODE,
                mutation: 'promote',
            })
        )
        expect(connected).toEqual({ allowed: true })

        world.reachable = []
        const refusal = await fail(
            service.assertSwarmMutationAllowed({
                organizationId: ORG,
                nodeId: NODE,
                mutation: 'promote',
            })
        )
        expect(refusal).toBeInstanceOf(IslandModeRefusal)
        expect(refusal).toMatchObject({
            code: 'ISLAND_MODE_REFUSED',
            mutation: 'promote',
            state: 'islanded',
            dependency: 'swarm-quorum',
        })
        const modeRefusal = refusal as IslandModeRefusal
        expect(modeRefusal.reason).toContain('islanded')
        expect(modeRefusal.manualPath).toContain(
            'Wait for the swarm roster to report reachable peers and quorum'
        )

        const preview = await run(
            service.previewSwarmMutation({
                organizationId: ORG,
                nodeId: NODE,
                mutation: 'promote',
            })
        )
        expect(preview).toMatchObject({
            allowed: false,
            refusal: {
                code: 'ISLAND_MODE_REFUSED',
                mutation: 'promote',
                state: 'islanded',
                dependency: 'swarm-quorum',
            },
        })
    })

    it('blocks quorum-sensitive mutations in degraded but allows local label/service updates', async () => {
        const { service, run, fail } = makeWorld({
            reachable: ['node-1', 'node-2'],
        })
        const status = await run(
            service.status({ organizationId: ORG, nodeId: NODE })
        )
        expect(status.state).toBe('degraded')

        expect(
            await run(
                service.assertSwarmMutationAllowed({
                    organizationId: ORG,
                    nodeId: NODE,
                    mutation: 'service_update',
                })
            )
        ).toEqual({ allowed: true })
        expect(
            await run(
                service.assertSwarmMutationAllowed({
                    organizationId: ORG,
                    nodeId: NODE,
                    mutation: 'label',
                })
            )
        ).toEqual({ allowed: true })

        const refusal = await fail(
            service.assertSwarmMutationAllowed({
                organizationId: ORG,
                nodeId: NODE,
                mutation: 'join',
            })
        )
        expect(refusal).toBeInstanceOf(IslandModeRefusal)
        expect(refusal).toMatchObject({
            mutation: 'join',
            state: 'degraded',
            dependency: 'swarm-quorum',
        })

        const preview = await run(
            service.previewSwarmMutation({
                organizationId: ORG,
                nodeId: NODE,
                mutation: 'service_scale',
            })
        )
        expect(preview).toEqual({ allowed: true })
    })

    it('blocks every mutation when the roster is empty (unknown state)', async () => {
        const { world, service, run, fail } = makeWorld()
        world.roster = { peerIds: [], peerLastSeen: {}, quorumRequired: null }
        world.reachable = []

        const refusal = await fail(
            service.assertSwarmMutationAllowed({
                organizationId: ORG,
                nodeId: NODE,
                mutation: 'label',
            })
        )
        expect(refusal).toBeInstanceOf(IslandModeRefusal)
        expect(refusal).toMatchObject({
            mutation: 'label',
            state: 'unknown',
            dependency: 'swarm-roster',
        })

        const view = await run(
            service.statusView({ organizationId: ORG, nodeId: NODE })
        )
        expect(view.state).toBe('unknown')
        expect(view.blockedMutations).toHaveLength(10)
        expect(view.refusalSummary).toMatchObject({
            code: 'ISLAND_MODE_REFUSED',
            dependency: 'swarm-roster',
            blockedMutationCount: 10,
        })
    })

    it('caches and reads a validated last-good ingress document with freshness', async () => {
        const { world, service, run, fail } = makeWorld()
        const content = { routes: [{ host: 'app.example.test', port: 8080 }] }
        const cached = await run(
            service.cacheLastGoodIngress({
                content,
                source: 'runtime-ingress',
                generation: 4,
            })
        )
        const expectedHash = islandIngressContentHash(content)
        expect(cached).toMatchObject({
            freshness: 'fresh',
            status: {
                lane: ISLAND_MODE_DEFAULT_LANE,
                presence: 'present',
                freshness: 'fresh',
                savedAt: NOW,
                contentHash: expectedHash,
                source: 'runtime-ingress',
                generation: 4,
                reason: null,
            },
            document: {
                lane: ISLAND_MODE_DEFAULT_LANE,
                schemaVersion: 1,
                content,
                contentHash: expectedHash,
                savedAt: NOW,
                source: 'runtime-ingress',
                generation: 4,
            },
        })
        expect(world.lastGood.get(ISLAND_MODE_DEFAULT_LANE)).toEqual(
            cached.document
        )

        const read = await run(service.lastGoodIngress())
        expect(read).toEqual(cached)

        world.nowMs = NOW + 120_000
        const staleRead = await run(service.lastGoodIngress())
        expect(staleRead.freshness).toBe('stale')

        world.nowMs = NOW + 120_000 + 1
        const expiredRead = await run(service.lastGoodIngress())
        expect(expiredRead.freshness).toBe('expired')

        const missing = await fail(service.lastGoodIngress('other'))
        expect(missing).toBeInstanceOf(IslandLastGoodIngressUnavailable)
        expect(missing).toMatchObject({
            lane: 'other',
            detailKind: 'missing',
        })
        expect(missing.manualPath).toContain('fleet snapshot')
    })

    it('refuses invalid cache input, mismatched hashes and corrupt stored documents', async () => {
        const { world, service, run, fail } = makeWorld()

        const empty = await fail(service.cacheLastGoodIngress({ content: {} }))
        expect(empty).toBeInstanceOf(IslandLastGoodIngressUnavailable)
        expect(empty).toMatchObject({ detailKind: 'invalid' })

        const badHash = await fail(
            service.cacheLastGoodIngress({
                content: { routes: [] },
                contentHash: 'b'.repeat(64),
            })
        )
        expect(badHash).toBeInstanceOf(IslandLastGoodIngressUnavailable)
        expect(badHash).toMatchObject({ detailKind: 'invalid' })
        expect(badHash.reason).toContain('contentHash')

        const secret = await fail(
            service.cacheLastGoodIngress({
                content: { routes: [], apiToken: 'raw-token' },
            })
        )
        expect(secret).toBeInstanceOf(IslandLastGoodIngressUnavailable)
        expect(secret).toMatchObject({ detailKind: 'invalid' })

        const valid = await run(
            service.cacheLastGoodIngress({ content: { routes: [] } })
        )
        world.lastGood.set(ISLAND_MODE_DEFAULT_LANE, {
            ...valid.document,
            contentHash: 'c'.repeat(64),
        })
        const tampered = await fail(service.lastGoodIngress())
        expect(tampered).toBeInstanceOf(IslandLastGoodIngressUnavailable)
        expect(tampered).toMatchObject({ detailKind: 'corrupt' })

        world.corruptLanes.add(ISLAND_MODE_DEFAULT_LANE)
        const corrupt = await fail(service.lastGoodIngress())
        expect(corrupt).toBeInstanceOf(IslandLastGoodIngressUnavailable)
        expect(corrupt).toMatchObject({ detailKind: 'corrupt' })
    })

    it('builds the status view from detection, transition and last-good status', async () => {
        const { world, service, run } = makeWorld()
        const input = { organizationId: ORG, nodeId: NODE }

        const connected = await run(service.statusView(input))
        expect(connected).toMatchObject({
            nodeId: NODE,
            state: 'connected',
            partition: 'none',
            rosterPeerCount: 3,
            reachablePeerCount: 3,
            quorumRequired: 2,
            stalePeers: [],
            blockedMutations: [],
            refusalSummary: null,
            lastGoodIngress: {
                lane: ISLAND_MODE_DEFAULT_LANE,
                presence: 'absent',
                freshness: 'unknown',
            },
        })
        expect(connected.lastGoodIngress.freshness).toBe('unknown')
        expect(connected.latestTransition).toMatchObject({
            state: 'connected',
            previousState: null,
        })

        await run(
            service.cacheLastGoodIngress({
                content: { routes: [{ host: 'app.example.test' }] },
            })
        )
        world.reachable = ['node-1']
        const islanded = await run(service.statusView(input))
        expect(islanded).toMatchObject({
            state: 'islanded',
            partition: 'quorum_lost',
            reachablePeerCount: 1,
            lastGoodIngress: {
                presence: 'present',
                freshness: 'fresh',
            },
            refusalSummary: {
                code: 'ISLAND_MODE_REFUSED',
                dependency: 'swarm-quorum',
            },
        })
        expect(islanded.blockedMutations).toHaveLength(10)
        expect(islanded.latestTransition).toMatchObject({
            state: 'islanded',
            previousState: 'connected',
        })

        world.corruptLanes.add(ISLAND_MODE_DEFAULT_LANE)
        const corruptView = await run(service.statusView(input))
        expect(corruptView.lastGoodIngress).toMatchObject({
            presence: 'corrupt',
            freshness: 'unknown',
        })
    })

    it('degrades corrupt roster snapshots to unknown or typed unavailable without throwing', async () => {
        const { world, service, run, fail } = makeWorld()
        const input = { organizationId: ORG, nodeId: NODE }

        world.roster = {
            peerIds: 'corrupt',
            peerLastSeen: 'corrupt',
            quorumRequired: Number.NaN,
        } as never
        const unknown = await run(service.status(input))
        expect(unknown).toMatchObject({
            state: 'unknown',
            rosterCount: 0,
            reachableCount: 0,
            persistedTransition: false,
        })
        expect(world.rows).toHaveLength(0)
        const view = await run(service.statusView(input))
        expect(view.state).toBe('unknown')
        expect(view.reachablePeerCount).toBe(0)
        expect(view.refusalSummary).toMatchObject({
            dependency: 'swarm-roster',
        })

        world.roster = {
            peerIds: [' node-1 ', 'node-1', '', 42, 'node-2'],
            peerLastSeen: { 'node-1': NOW, 'node-2': NOW },
            quorumRequired: Number.NaN,
        } as never
        world.reachable = ['node-1', 'node-2']
        const sanitized = await run(service.status(input))
        expect(sanitized).toMatchObject({
            state: 'connected',
            rosterCount: 2,
            reachableCount: 2,
            quorumRequired: 2,
        })

        world.roster = null as never
        const unavailable = await fail(service.status(input))
        expect(unavailable).toBeInstanceOf(IslandStatusUnavailable)
        expect(unavailable).toMatchObject({ dependency: 'swarm-roster' })
        expect((unavailable as IslandStatusUnavailable).reason).toContain(
            'malformed'
        )
    })

    it('maps every last-good ingress refusal case exactly with lane and manualPath', async () => {
        const { world, service, run, fail } = makeWorld()
        const expectRefusal = async (
            lane: string | undefined,
            detailKind: IslandLastGoodIngressUnavailable['detailKind'],
            expectedLane?: string
        ) => {
            const error = await fail(
                lane === undefined
                    ? service.lastGoodIngress()
                    : service.lastGoodIngress(lane)
            )
            expect(error).toBeInstanceOf(IslandLastGoodIngressUnavailable)
            expect(error).toMatchObject({
                lane: expectedLane ?? lane,
                detailKind,
                manualPath: ISLAND_LAST_GOOD_MANUAL_PATH,
            })
            expect(
                (error as IslandLastGoodIngressUnavailable).reason.length
            ).toBeGreaterThan(0)
            return error
        }

        await expectRefusal('BAD LANE', 'invalid')
        const nonString = await fail(service.lastGoodIngress(123 as never))
        expect(nonString).toBeInstanceOf(IslandLastGoodIngressUnavailable)
        expect(nonString).toMatchObject({
            lane: ISLAND_MODE_DEFAULT_LANE,
            detailKind: 'invalid',
            manualPath: ISLAND_LAST_GOOD_MANUAL_PATH,
        })

        await expectRefusal('missing-lane', 'missing')

        world.corruptLanes.add('corrupt-lane')
        await expectRefusal('corrupt-lane', 'corrupt')

        const cached = await run(
            service.cacheLastGoodIngress({
                lane: 'bad-doc',
                content: { routes: [] },
            })
        )
        world.lastGood.set('bad-doc', {
            ...cached.document,
            content: {},
        } as never)
        await expectRefusal('bad-doc', 'corrupt')

        world.lastGood.set('bad-hash', {
            ...cached.document,
            lane: 'bad-hash',
            contentHash: 'c'.repeat(64),
        })
        await expectRefusal('bad-hash', 'corrupt')

        world.failLastGoodRead = true
        await expectRefusal('unreachable-lane', 'unavailable')
    })

    it('never fabricates present/fresh statusView last-good across corrupt, absent, unavailable and invalid metadata', async () => {
        const { world, service, run } = makeWorld()
        const input = { organizationId: ORG, nodeId: NODE }

        const absent = await run(service.statusView(input))
        expect(absent.lastGoodIngress).toMatchObject({
            presence: 'absent',
            freshness: 'unknown',
            savedAt: null,
            contentHash: null,
        })

        world.corruptLanes.add(ISLAND_MODE_DEFAULT_LANE)
        const corrupt = await run(service.statusView(input))
        expect(corrupt.lastGoodIngress).toMatchObject({
            presence: 'corrupt',
            freshness: 'unknown',
            savedAt: null,
            contentHash: null,
        })
        world.corruptLanes.delete(ISLAND_MODE_DEFAULT_LANE)

        world.failLastGoodStatus = true
        const unavailable = await run(service.statusView(input))
        expect(unavailable.lastGoodIngress.presence).not.toBe('present')
        expect(unavailable.lastGoodIngress.freshness).toBe('unknown')
        expect(unavailable.lastGoodIngress.reason).toContain('unavailable')
        world.failLastGoodStatus = false

        world.rawStatus.set(ISLAND_MODE_DEFAULT_LANE, {
            lane: ISLAND_MODE_DEFAULT_LANE,
            presence: 'present',
            freshness: 'fresh',
            savedAt: Number.NaN,
            contentHash: 'a'.repeat(64),
            source: 'runtime-ingress',
            generation: 1,
            reason: null,
        })
        const malformed = await run(service.statusView(input))
        expect(malformed.lastGoodIngress.presence).not.toBe('present')
        expect(malformed.lastGoodIngress.freshness).toBe('unknown')

        world.rawStatus.set(ISLAND_MODE_DEFAULT_LANE, {
            lane: ISLAND_MODE_DEFAULT_LANE,
            presence: 'present',
            freshness: 'fresh',
            savedAt: NOW + 60_000,
            contentHash: 'a'.repeat(64),
            source: 'runtime-ingress',
            generation: 1,
            reason: null,
        })
        const future = await run(service.statusView(input))
        expect(future.lastGoodIngress).toMatchObject({
            presence: 'present',
            freshness: 'unknown',
        })
    })
})
