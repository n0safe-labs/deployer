import { describe, expect, it } from 'vitest'

import {
    ISLAND_LAST_GOOD_MAX_CONTENT_BYTES,
    islandLastGoodIngressCacheInputSchema,
    islandLastGoodIngressReadSchema,
    islandLastGoodIngressStatusSchema,
    islandModeContract,
    islandModeStatusViewSchema,
    islandSwarmMutationGuardResultSchema,
} from './index'

const HASH = 'a'.repeat(64)
const NOW = '2026-12-16T12:00:00.000Z'

const lastGoodStatus = {
    lane: 'default',
    presence: 'present' as const,
    freshness: 'fresh' as const,
    savedAt: 1_700_000_000_000,
    contentHash: HASH,
    source: 'runtime-ingress',
    generation: 3,
    reason: null,
}

const statusView = {
    nodeId: 'node-1',
    state: 'connected' as const,
    partition: 'none' as const,
    rosterPeerCount: 3,
    reachablePeerCount: 3,
    quorumRequired: 2,
    stalePeers: [],
    reason: 'All 3 roster peers are reachable and fresh.',
    observedAt: NOW,
    blockedMutations: [],
    refusalSummary: null,
    lastGoodIngress: lastGoodStatus,
    latestTransition: null,
}

const refusal = {
    code: 'ISLAND_MODE_REFUSED' as const,
    mutation: 'promote' as const,
    state: 'islanded' as const,
    dependency: 'swarm-quorum',
    reason: 'Only 0/3 roster peers are reachable; the node is islanded.',
    manualPath:
        'Wait for the swarm roster to report reachable peers and quorum, then retry the Swarm mutation; while partitioned use local read-only diagnostics.',
}

describe('fleet island mode contract', () => {
    it('mounts status, last-good and swarm guard procedures under /island-mode', () => {
        expect(Object.keys(islandModeContract).sort()).toEqual([
            'cacheLastGoodIngress',
            'lastGoodIngress',
            'lastGoodIngressStatus',
            'status',
            'swarmGuard',
        ])
        const meta = (contract: unknown) =>
            (
                contract as {
                    '~orpc': {
                        meta: { '~openapi': { method: string; path: string } }
                    }
                }
            )['~orpc'].meta['~openapi']
        expect(meta(islandModeContract.status)).toMatchObject({
            method: 'GET',
            path: '/{nodeId}/status',
        })
        expect(meta(islandModeContract.lastGoodIngress)).toMatchObject({
            method: 'GET',
            path: '/{nodeId}/last-good-ingress',
        })
        expect(meta(islandModeContract.cacheLastGoodIngress)).toMatchObject({
            method: 'POST',
            path: '/{nodeId}/last-good-ingress',
        })
        expect(meta(islandModeContract.swarmGuard)).toMatchObject({
            method: 'POST',
            path: '/{nodeId}/swarm-guard',
        })
    })

    it('validates the status view and refuses a fake healthy connected state', () => {
        expect(islandModeStatusViewSchema.parse(statusView)).toEqual(statusView)
        expect(
            islandModeStatusViewSchema.safeParse({
                ...statusView,
                rosterPeerCount: 0,
                reachablePeerCount: 0,
            }).success
        ).toBe(false)
        expect(
            islandModeStatusViewSchema.safeParse({
                ...statusView,
                reachablePeerCount: 2,
                stalePeers: ['node-3'],
            }).success
        ).toBe(false)
        expect(
            islandModeStatusViewSchema.safeParse({
                ...statusView,
                state: 'unknown',
                partition: 'unknown',
                rosterPeerCount: 0,
                reachablePeerCount: 0,
                quorumRequired: null,
                reason: 'The swarm roster is empty; island state is unknown.',
                refusalSummary: {
                    code: 'ISLAND_MODE_REFUSED',
                    dependency: 'swarm-roster',
                    reason: 'The swarm roster is empty.',
                    manualPath: refusal.manualPath,
                    blockedMutationCount: 10,
                },
            }).success
        ).toBe(true)
    })

    it('never accepts fresh freshness or metadata for a missing or corrupt cache', () => {
        expect(
            islandLastGoodIngressStatusSchema.safeParse({
                ...lastGoodStatus,
                presence: 'absent',
                savedAt: null,
                contentHash: null,
                source: null,
                generation: null,
                freshness: 'fresh',
            }).success
        ).toBe(false)
        expect(
            islandLastGoodIngressStatusSchema.safeParse({
                ...lastGoodStatus,
                presence: 'corrupt',
                freshness: 'unknown',
                savedAt: null,
                contentHash: null,
                source: null,
                generation: null,
                reason: 'Stored JSON is corrupt.',
            }).success
        ).toBe(true)
        expect(
            islandLastGoodIngressStatusSchema.safeParse({
                ...lastGoodStatus,
                presence: 'present',
                savedAt: null,
                freshness: 'fresh',
            }).success
        ).toBe(false)
    })

    it('bounds cache content, rejects secrets and binds read metadata to the document', () => {
        expect(
            islandLastGoodIngressCacheInputSchema.safeParse({
                content: { routes: [{ host: 'app.example.test' }] },
            }).success
        ).toBe(true)
        expect(
            islandLastGoodIngressCacheInputSchema.safeParse({ content: '   ' })
                .success
        ).toBe(false)
        expect(
            islandLastGoodIngressCacheInputSchema.safeParse({ content: {} })
                .success
        ).toBe(false)
        expect(
            islandLastGoodIngressCacheInputSchema.safeParse({
                content: { routes: [], apiToken: 'raw' },
            }).success
        ).toBe(false)
        expect(
            islandLastGoodIngressCacheInputSchema.safeParse({
                content: 'a'.repeat(ISLAND_LAST_GOOD_MAX_CONTENT_BYTES + 1),
            }).success
        ).toBe(false)
        const document = {
            lane: 'default',
            schemaVersion: 1,
            content: { routes: [] },
            contentHash: HASH,
            savedAt: 1_700_000_000_000,
            source: 'runtime-ingress',
            generation: 3,
        }
        expect(
            islandLastGoodIngressReadSchema.safeParse({
                status: lastGoodStatus,
                document,
                freshness: 'fresh',
            }).success
        ).toBe(true)
        expect(
            islandLastGoodIngressReadSchema.safeParse({
                status: lastGoodStatus,
                document: { ...document, contentHash: 'b'.repeat(64) },
                freshness: 'fresh',
            }).success
        ).toBe(false)
    })

    it('represents refused Swarm mutations with reason and manual path', () => {
        expect(
            islandSwarmMutationGuardResultSchema.parse({ allowed: true })
        ).toEqual({ allowed: true })
        expect(
            islandSwarmMutationGuardResultSchema.parse({
                allowed: false,
                refusal,
            })
        ).toEqual({ allowed: false, refusal })
        expect(refusal.reason.length).toBeGreaterThan(0)
        expect(refusal.manualPath.length).toBeGreaterThan(0)
        expect(
            islandSwarmMutationGuardResultSchema.safeParse({
                allowed: false,
                refusal: { ...refusal, manualPath: '' },
            }).success
        ).toBe(false)
    })
})
