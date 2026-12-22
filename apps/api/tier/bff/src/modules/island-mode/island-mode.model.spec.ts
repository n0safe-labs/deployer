import { describe, expect, it } from 'vitest'

import { bffIslandModeStatusSchema } from '@deployer/bff-contracts/modules/fleet/island-mode'
import {
    ISLAND_QUORUM_SENSITIVE_MUTATIONS,
    ISLAND_SWARM_MUTATIONS,
    islandModeStatusViewSchema,
    type IslandModeStatusView,
} from '@deployer/fleet-contracts/modules/island-mode/schemas'

import {
    ISLAND_MODE_REFUSAL_BANNER_KEY,
    islandAgeLabelKey,
    toIslandModeModel,
} from './island-mode.model'

const OBSERVED = '2026-12-16T12:00:00.000Z'
const OBSERVED_MS = Date.parse(OBSERVED)
const HASH = 'a'.repeat(64)

function connectedStatus(): IslandModeStatusView {
    return islandModeStatusViewSchema.parse({
        nodeId: 'node-1',
        state: 'connected',
        partition: 'none',
        rosterPeerCount: 3,
        reachablePeerCount: 3,
        quorumRequired: 2,
        stalePeers: [],
        reason: 'All 3 roster peers are reachable and fresh (quorum 2).',
        observedAt: OBSERVED,
        blockedMutations: [],
        refusalSummary: null,
        lastGoodIngress: {
            lane: 'default',
            presence: 'present',
            freshness: 'fresh',
            savedAt: OBSERVED_MS - 5_000,
            contentHash: HASH,
            source: 'runtime-ingress',
            generation: 3,
            reason: null,
        },
        latestTransition: null,
    })
}

describe('island mode screen model', () => {
    it('maps connected status to a healthy model with last-good freshness and age', () => {
        const model = toIslandModeModel(connectedStatus())
        expect(model).toMatchObject({
            state: 'connected',
            stateLabelKey: 'fleet.islandMode.state.connected',
            healthy: true,
            tone: 'success',
            partitionLabelKey: 'fleet.islandMode.partition.none',
            counts: {
                rosterPeerCount: 3,
                reachablePeerCount: 3,
                quorumRequired: 2,
                stalePeerCount: 0,
                summaryKey: 'fleet.islandMode.counts.connected',
            },
            banner: null,
            blockedMutations: [],
            blockedMutationNotices: [],
            lastGoodIngress: {
                lane: 'default',
                presence: 'present',
                freshness: 'fresh',
                ageMs: 5_000,
                ageLabelKey: 'fleet.islandMode.lastGoodIngress.age.seconds',
                freshnessLabelKey:
                    'fleet.islandMode.lastGoodIngress.freshness.fresh',
                statusLabelKey:
                    'fleet.islandMode.lastGoodIngress.status.present',
                usable: true,
            },
            refusal: null,
            observedAt: OBSERVED,
        })
        expect(bffIslandModeStatusSchema.parse(model)).toEqual(model)
    })

    it('maps degraded status with quorum-sensitive notices and refusal details', () => {
        const status = islandModeStatusViewSchema.parse({
            ...connectedStatus(),
            state: 'degraded',
            partition: 'partial',
            reachablePeerCount: 2,
            stalePeers: ['node-3'],
            reason: '2/3 roster peers are reachable and fresh; one peer is stale.',
            blockedMutations: [...ISLAND_QUORUM_SENSITIVE_MUTATIONS],
            refusalSummary: {
                code: 'ISLAND_MODE_REFUSED',
                dependency: 'swarm-quorum',
                reason: 'Quorum-sensitive Swarm mutations are blocked while the node is degraded.',
                manualPath: 'Wait for every roster peer, then retry.',
                blockedMutationCount: ISLAND_QUORUM_SENSITIVE_MUTATIONS.length,
            },
            lastGoodIngress: {
                ...connectedStatus().lastGoodIngress,
                freshness: 'stale',
                savedAt: OBSERVED_MS - 120_000,
                reason: null,
            },
        })
        const model = toIslandModeModel(status, {
            refusal: {
                code: 'ISLAND_MODE_REFUSED',
                mutation: 'join',
                state: 'degraded',
                dependency: 'swarm-quorum',
                reason: 'Join requires a healthy quorum.',
                manualPath: 'Wait for every roster peer, then retry.',
            },
        })
        expect(model).toMatchObject({
            state: 'degraded',
            healthy: false,
            tone: 'warning',
            banner: {
                titleKey: 'fleet.islandMode.banner.degraded',
                reason: 'Quorum-sensitive Swarm mutations are blocked while the node is degraded.',
                manualPath: 'Wait for every roster peer, then retry.',
            },
            counts: { stalePeerCount: 1 },
            lastGoodIngress: {
                freshness: 'stale',
                ageMs: 120_000,
                ageLabelKey: 'fleet.islandMode.lastGoodIngress.age.minutes',
                usable: true,
            },
            refusal: {
                code: 'ISLAND_MODE_REFUSED',
                mutation: 'join',
                state: 'degraded',
                dependency: 'swarm-quorum',
                reason: 'Join requires a healthy quorum.',
                manualPath: 'Wait for every roster peer, then retry.',
                bannerKey: ISLAND_MODE_REFUSAL_BANNER_KEY,
            },
        })
        expect(model.blockedMutations).toEqual([
            ...ISLAND_QUORUM_SENSITIVE_MUTATIONS,
        ])
        expect(model.blockedMutationNotices).toHaveLength(
            ISLAND_QUORUM_SENSITIVE_MUTATIONS.length
        )
        expect(model.blockedMutationNotices[0]).toMatchObject({
            mutation: 'join',
            labelKey: 'fleet.islandMode.mutation.join',
            dependency: 'swarm-quorum',
            manualPath: 'Wait for every roster peer, then retry.',
        })
        expect(model.blockedMutationNotices[0]?.reason).toContain("'join'")
        expect(bffIslandModeStatusSchema.parse(model)).toEqual(model)
    })

    it('maps islanded and corrupt last-good ingress without presenting it as fresh', () => {
        const status = islandModeStatusViewSchema.parse({
            ...connectedStatus(),
            state: 'islanded',
            partition: 'isolated',
            reachablePeerCount: 0,
            stalePeers: ['node-1', 'node-2', 'node-3'],
            reason: 'No roster peers are reachable; the node is islanded.',
            blockedMutations: [...ISLAND_SWARM_MUTATIONS],
            refusalSummary: {
                code: 'ISLAND_MODE_REFUSED',
                dependency: 'swarm-quorum',
                reason: 'Swarm mutations are blocked while the node is islanded.',
                manualPath:
                    'Wait for the swarm roster to report reachable peers and quorum, then retry the Swarm mutation; while partitioned use local read-only diagnostics.',
                blockedMutationCount: ISLAND_SWARM_MUTATIONS.length,
            },
            lastGoodIngress: {
                lane: 'default',
                presence: 'corrupt',
                freshness: 'unknown',
                savedAt: null,
                contentHash: null,
                source: null,
                generation: null,
                reason: 'Stored last-good ingress JSON is corrupt.',
            },
        })
        const model = toIslandModeModel(status)
        expect(model).toMatchObject({
            state: 'islanded',
            healthy: false,
            tone: 'danger',
            banner: {
                titleKey: 'fleet.islandMode.banner.islanded',
            },
            lastGoodIngress: {
                presence: 'corrupt',
                freshness: 'unknown',
                savedAt: null,
                ageMs: null,
                ageLabelKey: 'fleet.islandMode.lastGoodIngress.age.unknown',
                freshnessLabelKey:
                    'fleet.islandMode.lastGoodIngress.freshness.unknown',
                statusLabelKey:
                    'fleet.islandMode.lastGoodIngress.status.corrupt',
                usable: false,
                reason: 'Stored last-good ingress JSON is corrupt.',
            },
        })
        expect(model.blockedMutations).toEqual([...ISLAND_SWARM_MUTATIONS])
        expect(model.blockedMutationNotices).toHaveLength(10)
        expect(bffIslandModeStatusSchema.parse(model)).toEqual(model)
    })

    it('maps an empty roster unknown state as neutral and blocked, never healthy', () => {
        const status = islandModeStatusViewSchema.parse({
            nodeId: 'node-1',
            state: 'unknown',
            partition: 'unknown',
            rosterPeerCount: 0,
            reachablePeerCount: 0,
            quorumRequired: null,
            stalePeers: [],
            reason: 'The swarm roster is empty; island state is unknown.',
            observedAt: OBSERVED,
            blockedMutations: [...ISLAND_SWARM_MUTATIONS],
            refusalSummary: {
                code: 'ISLAND_MODE_REFUSED',
                dependency: 'swarm-roster',
                reason: 'Swarm mutations are blocked because island state is unknown.',
                manualPath:
                    'Wait for the swarm roster to report reachable peers and quorum, then retry the Swarm mutation; while partitioned use local read-only diagnostics.',
                blockedMutationCount: ISLAND_SWARM_MUTATIONS.length,
            },
            lastGoodIngress: {
                lane: 'default',
                presence: 'absent',
                freshness: 'unknown',
                savedAt: null,
                contentHash: null,
                source: null,
                generation: null,
                reason: 'No last-good ingress is cached.',
            },
            latestTransition: null,
        })
        const model = toIslandModeModel(status)
        expect(model).toMatchObject({
            state: 'unknown',
            healthy: false,
            tone: 'neutral',
            stateLabelKey: 'fleet.islandMode.state.unknown',
            banner: { titleKey: 'fleet.islandMode.banner.unknown' },
            lastGoodIngress: {
                presence: 'absent',
                freshness: 'unknown',
                usable: false,
                ageMs: null,
            },
        })
        expect(bffIslandModeStatusSchema.parse(model)).toEqual(model)
    })

    it('never maps a missing status to healthy or a fresh last-good cache', () => {
        for (const missing of [null, undefined]) {
            const model = toIslandModeModel(missing)
            expect(model).toMatchObject({
                state: 'unknown',
                healthy: false,
                tone: 'neutral',
                stateLabelKey: 'fleet.islandMode.state.unknown',
                blockedMutations: [...ISLAND_SWARM_MUTATIONS],
                lastGoodIngress: {
                    presence: 'absent',
                    freshness: 'unknown',
                    savedAt: null,
                    ageMs: null,
                    usable: false,
                },
                observedAt: null,
            })
            expect(model.blockedMutationNotices).toHaveLength(10)
            expect(model.banner).not.toBeNull()
            expect(bffIslandModeStatusSchema.parse(model)).toEqual(model)
        }
        expect(toIslandModeModel(null)).toEqual(toIslandModeModel(undefined))
    })

    it('downgrades freshness to unknown when savedAt cannot be aged and buckets ages', () => {
        const base = connectedStatus()
        const nowBeforeSaved = toIslandModeModel(base, {
            now: OBSERVED_MS - 10_000,
        })
        expect(nowBeforeSaved.lastGoodIngress).toMatchObject({
            presence: 'present',
            freshness: 'unknown',
            savedAt: OBSERVED_MS - 5_000,
            ageMs: null,
            usable: false,
        })
        expect(bffIslandModeStatusSchema.parse(nowBeforeSaved)).toEqual(
            nowBeforeSaved
        )

        const savedAt = base.lastGoodIngress.savedAt ?? 0
        expect(islandAgeLabelKey(1_000)).toBe(
            'fleet.islandMode.lastGoodIngress.age.seconds'
        )
        expect(islandAgeLabelKey(5 * 60_000)).toBe(
            'fleet.islandMode.lastGoodIngress.age.minutes'
        )
        expect(islandAgeLabelKey(3 * 3_600_000)).toBe(
            'fleet.islandMode.lastGoodIngress.age.hours'
        )
        expect(islandAgeLabelKey(72 * 3_600_000)).toBe(
            'fleet.islandMode.lastGoodIngress.age.days'
        )
        expect(islandAgeLabelKey(null)).toBe(
            'fleet.islandMode.lastGoodIngress.age.unknown'
        )
        const later = toIslandModeModel(base, { now: savedAt + 90_000_000 })
        expect(later.lastGoodIngress.ageMs).toBe(90_000_000)
        expect(later.lastGoodIngress.ageLabelKey).toBe(
            'fleet.islandMode.lastGoodIngress.age.days'
        )
    })
})
