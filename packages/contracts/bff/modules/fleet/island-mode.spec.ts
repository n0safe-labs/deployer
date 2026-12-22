import { describe, expect, it } from 'vitest'

import {
    bffIslandModeLastGoodIngressSchema,
    bffIslandModeStatusSchema,
} from './island-mode'

const connected = {
    state: 'connected' as const,
    stateLabelKey: 'fleet.islandMode.state.connected',
    healthy: true,
    tone: 'success' as const,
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
        presence: 'present' as const,
        freshness: 'fresh' as const,
        savedAt: 1_700_000_000_000,
        ageMs: 5000,
        ageLabelKey: 'fleet.islandMode.lastGoodIngress.age.seconds',
        freshnessLabelKey: 'fleet.islandMode.lastGoodIngress.freshness.fresh',
        statusLabelKey: 'fleet.islandMode.lastGoodIngress.status.present',
        usable: true,
        reason: null,
    },
    refusal: null,
    observedAt: '2026-12-16T12:00:00.000Z',
}

describe('BFF island mode model contract', () => {
    it('accepts a coherent connected model and refuses inconsistent healthy payloads', () => {
        expect(bffIslandModeStatusSchema.parse(connected)).toEqual(connected)
        expect(
            bffIslandModeStatusSchema.safeParse({
                ...connected,
                state: 'unknown',
                stateLabelKey: 'fleet.islandMode.state.unknown',
            }).success
        ).toBe(false)
        expect(
            bffIslandModeStatusSchema.safeParse({
                ...connected,
                healthy: true,
                tone: 'neutral',
                banner: {
                    titleKey: 'fleet.islandMode.banner.unknown',
                    reason: 'Island state is unknown.',
                    manualPath: null,
                },
            }).success
        ).toBe(false)
        expect(
            bffIslandModeStatusSchema.safeParse({
                ...connected,
                banner: {
                    titleKey: 'fleet.islandMode.banner.degraded',
                    reason: 'One peer is stale.',
                    manualPath: null,
                },
                counts: {
                    ...connected.counts,
                    reachablePeerCount: 2,
                    stalePeerCount: 1,
                },
            }).success
        ).toBe(false)
    })

    it('never maps absent or corrupt last-good ingress to fresh or usable', () => {
        expect(
            bffIslandModeLastGoodIngressSchema.safeParse({
                ...connected.lastGoodIngress,
                presence: 'absent',
                freshness: 'unknown',
                savedAt: null,
                ageMs: null,
                ageLabelKey: 'fleet.islandMode.lastGoodIngress.age.unknown',
                freshnessLabelKey:
                    'fleet.islandMode.lastGoodIngress.freshness.unknown',
                statusLabelKey:
                    'fleet.islandMode.lastGoodIngress.status.absent',
                usable: false,
                reason: 'No last-good ingress cached.',
            }).success
        ).toBe(true)
        expect(
            bffIslandModeLastGoodIngressSchema.safeParse({
                ...connected.lastGoodIngress,
                presence: 'corrupt',
                usable: true,
            }).success
        ).toBe(false)
        expect(
            bffIslandModeLastGoodIngressSchema.safeParse({
                ...connected.lastGoodIngress,
                freshness: 'unknown',
                usable: true,
            }).success
        ).toBe(false)
    })
})
