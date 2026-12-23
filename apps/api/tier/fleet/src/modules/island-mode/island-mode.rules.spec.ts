import { describe, expect, it } from 'vitest'

import {
    ISLAND_DEGRADED_ALLOWED_MUTATIONS,
    ISLAND_QUORUM_SENSITIVE_MUTATIONS,
    ISLAND_SWARM_MUTATIONS,
} from '@deployer/fleet-contracts/modules/island-mode/schemas'

import { IslandModeRefusal } from './island-mode.errors'
import {
    assertSwarmMutationAllowed,
    blockedMutationsForState,
    classifyPartition,
    detectIslandState,
    islandIngressContentHash,
    lastGoodIngressFreshness,
    peerIdsOf,
    refusalSummaryForState,
    resolveQuorum,
    toEpochMs,
} from './island-mode.rules'

const NOW = Date.parse('2026-12-16T12:00:00.000Z')
const ROSTER = ['node-1', 'node-2', 'node-3'] as const

const freshPeers = (at = NOW) => ({
    'node-1': at,
    'node-2': at,
    'node-3': at,
})

describe('detectIslandState', () => {
    it('marks connected only when every roster peer is reachable and fresh', () => {
        const result = detectIslandState({
            rosterPeerIds: ROSTER,
            reachablePeerIds: ROSTER,
            now: NOW,
            peerLastSeen: freshPeers(),
            staleAfterMs: 60_000,
        })
        expect(result).toMatchObject({
            state: 'connected',
            rosterCount: 3,
            reachableCount: 3,
            quorumRequired: 2,
            stalePeers: [],
            observedAt: '2026-12-16T12:00:00.000Z',
        })
    })

    it('treats an empty roster as unknown and never healthy', () => {
        const result = detectIslandState({
            rosterPeerIds: [],
            reachablePeerIds: [],
            now: NOW,
            peerLastSeen: {},
        })
        expect(result.state).toBe('unknown')
        expect(result.rosterCount).toBe(0)
        expect(result.reachableCount).toBe(0)
        expect(result.reason).toContain('empty')
    })

    it('treats zero reachable roster peers as islanded', () => {
        const result = detectIslandState({
            rosterPeerIds: ROSTER,
            reachablePeerIds: [],
            now: NOW,
            peerLastSeen: freshPeers(),
        })
        expect(result.state).toBe('islanded')
        expect(result.reachableCount).toBe(0)
        expect(result.reason).toContain('islanded')
    })

    it('marks below-quorum reachability as islanded', () => {
        const result = detectIslandState({
            rosterPeerIds: ROSTER,
            reachablePeerIds: ['node-1'],
            now: NOW,
            peerLastSeen: freshPeers(),
            quorumRequired: 2,
        })
        expect(result.state).toBe('islanded')
        expect(result.quorumRequired).toBe(2)
        expect(result.reachableCount).toBe(1)
    })

    it('marks partial or stale reachability as degraded when quorum holds', () => {
        const partial = detectIslandState({
            rosterPeerIds: ROSTER,
            reachablePeerIds: ['node-1', 'node-2'],
            now: NOW,
            peerLastSeen: freshPeers(),
        })
        expect(partial).toMatchObject({
            state: 'degraded',
            reachableCount: 2,
            rosterCount: 3,
        })

        const stale = detectIslandState({
            rosterPeerIds: ROSTER,
            reachablePeerIds: ROSTER,
            now: NOW,
            peerLastSeen: {
                ...freshPeers(),
                'node-3': NOW - 120_000,
            },
            staleAfterMs: 60_000,
        })
        expect(stale.state).toBe('degraded')
        expect(stale.reachableCount).toBe(2)
        expect(stale.stalePeers).toEqual(['node-3'])
    })

    it('never counts a reachable peer without a fresh lastSeen entry', () => {
        const result = detectIslandState({
            rosterPeerIds: ['node-1', 'node-2', 'node-3'],
            reachablePeerIds: ['node-1', 'node-2', 'node-3'],
            now: NOW,
            // node-3 is missing from lastSeen and must not be treated as healthy.
            peerLastSeen: {
                'node-1': NOW,
                'node-2': NOW,
            },
        })
        expect(result.state).toBe('degraded')
        expect(result.reachableCount).toBe(2)
        expect(result.stalePeers).toEqual(['node-3'])
    })

    it('honours an explicit quorum requirement and ignores unknown peers', () => {
        const result = detectIslandState({
            rosterPeerIds: ['node-1', 'node-2', 'node-3'],
            reachablePeerIds: ['node-1', 'node-2', 'unknown-peer'],
            quorumRequired: 2,
            now: NOW,
            peerLastSeen: {
                ...freshPeers(),
                'unknown-peer': NOW,
            },
        })
        expect(result.state).toBe('degraded')
        expect(result.quorumRequired).toBe(2)
        expect(result.rosterCount).toBe(3)
        expect(result.reachableCount).toBe(2)

        const impossibleQuorum = detectIslandState({
            rosterPeerIds: ['node-1', 'node-2'],
            reachablePeerIds: ['node-1', 'node-2'],
            quorumRequired: 3,
            now: NOW,
            peerLastSeen: freshPeers(),
        })
        expect(impossibleQuorum.state).toBe('islanded')
    })

    it('classifies each partition shape explicitly', () => {
        expect(
            classifyPartition({
                rosterPeerIds: ROSTER,
                reachablePeerIds: ROSTER,
                now: NOW,
                peerLastSeen: freshPeers(),
            })
        ).toBe('none')
        expect(
            classifyPartition({
                rosterPeerIds: ROSTER,
                reachablePeerIds: ['node-1', 'node-2'],
                now: NOW,
                peerLastSeen: freshPeers(),
            })
        ).toBe('partial')
        expect(
            classifyPartition({
                rosterPeerIds: ROSTER,
                reachablePeerIds: ['node-1'],
                now: NOW,
                peerLastSeen: freshPeers(),
                quorumRequired: 2,
            })
        ).toBe('quorum_lost')
        expect(
            classifyPartition({
                rosterPeerIds: ROSTER,
                reachablePeerIds: [],
                now: NOW,
                peerLastSeen: freshPeers(),
            })
        ).toBe('isolated')
        expect(
            classifyPartition({
                rosterPeerIds: [],
                reachablePeerIds: [],
                now: NOW,
                peerLastSeen: {},
            })
        ).toBe('unknown')
    })

    it('never throws on corrupt roster/reachable/quorum inputs and degrades safely', () => {
        for (const corruptRoster of [
            null,
            undefined,
            'node-1,node-2',
            42,
            { 0: 'node-1' },
        ] as unknown[]) {
            const result = detectIslandState({
                rosterPeerIds: corruptRoster as readonly string[],
                reachablePeerIds: ROSTER,
                now: NOW,
                peerLastSeen: freshPeers(),
            })
            expect(result.state).toBe('unknown')
            expect(result.rosterCount).toBe(0)
            expect(result.reachableCount).toBe(0)
            expect(result.quorumRequired).toBe(0)
        }

        expect(
            peerIdsOf([
                ' node-1 ',
                'node-1',
                '',
                '   ',
                42,
                null,
                undefined,
                'node-2',
            ])
        ).toEqual(['node-1', 'node-2'])
        expect(peerIdsOf('not-an-array')).toEqual([])

        const corruptEntries = detectIslandState({
            rosterPeerIds: ['node-1', 7, '', '  ', null, 'node-1'] as never,
            reachablePeerIds: ['node-1', 7, ''] as never,
            now: NOW,
            peerLastSeen: { 'node-1': NOW },
        })
        expect(corruptEntries).toMatchObject({
            state: 'connected',
            rosterCount: 1,
            reachableCount: 1,
            quorumRequired: 1,
        })

        const corruptReachable = detectIslandState({
            rosterPeerIds: ROSTER,
            reachablePeerIds: 'node-1,node-2' as never,
            now: NOW,
            peerLastSeen: freshPeers(),
        })
        expect(corruptReachable.state).toBe('islanded')
        expect(corruptReachable.reachableCount).toBe(0)
    })

    it('falls back to strict majority quorum for invalid quorumRequired values', () => {
        expect(resolveQuorum(0, 2)).toBe(0)
        expect(resolveQuorum(-1, 2)).toBe(0)
        expect(resolveQuorum(3, 2)).toBe(2)
        expect(resolveQuorum(3, 0)).toBe(0)
        for (const corrupt of [
            Number.NaN,
            Number.POSITIVE_INFINITY,
            Number.NEGATIVE_INFINITY,
            -1,
            1.5,
            '2',
            null,
            undefined,
        ]) {
            expect(resolveQuorum(3, corrupt)).toBe(2)
            const result = detectIslandState({
                rosterPeerIds: ROSTER,
                reachablePeerIds: ['node-1', 'node-2'],
                quorumRequired: corrupt as never,
                now: NOW,
                peerLastSeen: freshPeers(),
            })
            expect(result.quorumRequired).toBe(2)
            expect(result.state).toBe('degraded')
        }
    })

    it('treats corrupt peerLastSeen maps conservatively without throwing', () => {
        const corruptMaps: unknown[] = [
            null,
            undefined,
            'corrupt',
            42,
            ['node-1', 'node-2', 'node-3'],
            { 'node-1': 'not-a-date', 'node-2': Number.NaN, 'node-3': -1 },
            { 'node-1': new Date(Number.NaN), 'node-2': Infinity },
        ]
        for (const peerLastSeen of corruptMaps) {
            const result = detectIslandState({
                rosterPeerIds: ROSTER,
                reachablePeerIds: ROSTER,
                now: NOW,
                peerLastSeen: peerLastSeen as never,
            })
            expect(result.state).toBe('islanded')
            expect(result.reachableCount).toBe(0)
            expect(result.stalePeers).toEqual([...ROSTER])
        }

        const throwingSeen: Record<string, unknown> = {}
        Object.defineProperty(throwingSeen, 'node-1', {
            get() {
                throw new Error('corrupt getter')
            },
        })
        const thrown = detectIslandState({
            rosterPeerIds: ['node-1'],
            reachablePeerIds: ['node-1'],
            now: NOW,
            peerLastSeen: throwingSeen as never,
        })
        expect(thrown.state).toBe('islanded')
        expect(thrown.reachableCount).toBe(0)

        const inherited = Object.create({ 'node-1': NOW }) as Record<
            string,
            unknown
        >
        const inheritedResult = detectIslandState({
            rosterPeerIds: ['node-1'],
            reachablePeerIds: ['node-1'],
            now: NOW,
            peerLastSeen: inherited as never,
        })
        expect(inheritedResult.state).toBe('islanded')
    })

    it('rejects out-of-range timestamps and invalid clocks without throwing', () => {
        expect(toEpochMs(new Date(Number.NaN))).toBeNull()
        expect(toEpochMs(1e20)).toBeNull()
        expect(toEpochMs(-1e20)).toBeNull()
        expect(toEpochMs(Number.POSITIVE_INFINITY)).toBeNull()
        expect(toEpochMs('not-a-date')).toBeNull()

        const result = detectIslandState({
            rosterPeerIds: ROSTER,
            reachablePeerIds: ROSTER,
            now: 1e20,
            peerLastSeen: freshPeers(),
        })
        expect(result.state).toBe('unknown')
        expect(result.reason).toContain('clock')
        expect(result.observedAt).toBe('1970-01-01T00:00:00.000Z')

        const invalidClock = detectIslandState({
            rosterPeerIds: ROSTER,
            reachablePeerIds: ROSTER,
            now: new Date(Number.NaN),
            peerLastSeen: freshPeers(),
        })
        expect(invalidClock.state).toBe('unknown')
    })
})

describe('Swarm mutation guard policy', () => {
    it('allows every mutation when connected', () => {
        for (const mutation of ISLAND_SWARM_MUTATIONS) {
            expect(
                assertSwarmMutationAllowed(
                    { state: 'connected', reason: 'all fresh' },
                    mutation
                )
            ).toEqual({ allowed: true })
        }
        expect(blockedMutationsForState('connected')).toEqual([])
        expect(refusalSummaryForState('connected', 'ok')).toBeNull()
    })

    it('blocks every Swarm mutation when islanded or unknown', () => {
        for (const state of ['islanded', 'unknown'] as const) {
            for (const mutation of ISLAND_SWARM_MUTATIONS) {
                const decision = assertSwarmMutationAllowed(
                    { state, reason: `${state} reason` },
                    mutation
                )
                expect(decision.allowed).toBe(false)
                if (decision.allowed) continue
                expect(decision.refusal).toBeInstanceOf(IslandModeRefusal)
                expect(decision.refusal).toMatchObject({
                    code: 'ISLAND_MODE_REFUSED',
                    mutation,
                    state,
                    dependency:
                        state === 'unknown' ? 'swarm-roster' : 'swarm-quorum',
                })
                expect(decision.refusal.reason).toContain(mutation)
                expect(decision.refusal.manualPath.length).toBeGreaterThan(0)
            }
            expect(blockedMutationsForState(state)).toEqual(
                ISLAND_SWARM_MUTATIONS
            )
            expect(refusalSummaryForState(state, 'reason')).toMatchObject({
                code: 'ISLAND_MODE_REFUSED',
                blockedMutationCount: ISLAND_SWARM_MUTATIONS.length,
            })
        }
    })

    it('blocks quorum-sensitive mutations in degraded and allows local updates', () => {
        for (const mutation of ISLAND_SWARM_MUTATIONS) {
            const decision = assertSwarmMutationAllowed(
                { state: 'degraded', reason: 'one peer stale' },
                mutation
            )
            const quorumSensitive = (
                ISLAND_QUORUM_SENSITIVE_MUTATIONS as readonly string[]
            ).includes(mutation)
            const localAllowed = (
                ISLAND_DEGRADED_ALLOWED_MUTATIONS as readonly string[]
            ).includes(mutation)
            if (quorumSensitive) {
                expect(decision.allowed).toBe(false)
                if (!decision.allowed) {
                    expect(decision.refusal.state).toBe('degraded')
                    expect(decision.refusal.dependency).toBe('swarm-quorum')
                    expect(decision.refusal.manualPath).toContain(
                        'label and service updates'
                    )
                }
            } else if (localAllowed) {
                expect(decision).toEqual({ allowed: true })
            } else {
                // The policy is exhaustive: every mutation is classified.
                expect(quorumSensitive).toBe(true)
            }
        }
        expect(blockedMutationsForState('degraded')).toEqual(
            ISLAND_QUORUM_SENSITIVE_MUTATIONS
        )
        expect(
            refusalSummaryForState('degraded', 'one peer stale')
        ).toMatchObject({
            dependency: 'swarm-quorum',
            blockedMutationCount: ISLAND_QUORUM_SENSITIVE_MUTATIONS.length,
        })
    })

    it('treats missing status as unknown and refuses every mutation', () => {
        expect(assertSwarmMutationAllowed(undefined, 'label').allowed).toBe(
            false
        )
        expect(assertSwarmMutationAllowed(null, 'service_scale').allowed).toBe(
            false
        )
    })
})

describe('lastGoodIngressFreshness', () => {
    const SAVED = Date.parse('2026-12-16T12:00:00.000Z')
    const MAX = 60_000

    it('reports fresh, stale and expired around the max age window', () => {
        expect(lastGoodIngressFreshness(SAVED, SAVED + MAX, MAX)).toBe('fresh')
        expect(lastGoodIngressFreshness(SAVED, SAVED + MAX + 1, MAX)).toBe(
            'stale'
        )
        expect(lastGoodIngressFreshness(SAVED, SAVED + MAX * 2, MAX)).toBe(
            'stale'
        )
        expect(lastGoodIngressFreshness(SAVED, SAVED + MAX * 2 + 1, MAX)).toBe(
            'expired'
        )
    })

    it('returns unknown for missing, future or invalid timestamps', () => {
        expect(lastGoodIngressFreshness(undefined, SAVED, MAX)).toBe('unknown')
        expect(lastGoodIngressFreshness(null, SAVED, MAX)).toBe('unknown')
        expect(lastGoodIngressFreshness('not-a-date', SAVED, MAX)).toBe(
            'unknown'
        )
        expect(lastGoodIngressFreshness(SAVED, SAVED - 1, MAX)).toBe('unknown')
        expect(lastGoodIngressFreshness(SAVED, SAVED, 0)).toBe('unknown')
        expect(lastGoodIngressFreshness(SAVED, SAVED, Number.NaN)).toBe(
            'unknown'
        )
    })
})

describe('ingress content hashing', () => {
    it('is sha256 over key-sorted canonical JSON', () => {
        expect(islandIngressContentHash({ b: 2, a: 1 })).toBe(
            islandIngressContentHash({ a: 1, b: 2 })
        )
        expect(islandIngressContentHash({ a: 1 })).toMatch(/^[0-9a-f]{64}$/)
        expect(islandIngressContentHash('route')).not.toBe(
            islandIngressContentHash('other')
        )
    })
})
