import { describe, expect, it } from 'vitest'

import type { DeploymentWindowEvent } from '@deployer/runtime-contracts/modules/deployment/window'

import {
    keyCounts,
    mergeBreakdown,
    newestEvents,
    utcDayKey,
} from './deployment-window.plan'

const at = (iso: string) => new Date(iso)

const event = (
    id: string,
    kind: DeploymentWindowEvent['kind'],
    iso: string
): DeploymentWindowEvent => ({
    id,
    kind,
    at: at(iso),
    outcome: kind === 'deploy' ? 'success' : 'completed',
    deploymentId: `deployment-${id}`,
    serviceId: 'service-1',
    environment: 'production',
})

describe('mergeBreakdown', () => {
    it('merges both halves of one key and keeps keys that exist on only one side', () => {
        expect(
            mergeBreakdown(
                [
                    { key: 'success', count: 3 },
                    { key: 'failed', count: 1 },
                ],
                [
                    { key: 'success', count: 2 },
                    { key: 'cancelled', count: 4 },
                ]
            )
        ).toEqual([
            { key: 'success', deployments: 3, rollbacks: 2 },
            { key: 'failed', deployments: 1, rollbacks: 0 },
            { key: 'cancelled', deployments: 0, rollbacks: 4 },
        ])
    })

    it('sorts by deployments descending, then key ascending', () => {
        expect(
            mergeBreakdown(
                [
                    { key: 'production', count: 2 },
                    { key: 'qa', count: 2 },
                    { key: 'staging', count: 5 },
                ],
                []
            ).map((row) => row.key)
        ).toEqual(['staging', 'production', 'qa'])
    })

    it('answers an empty breakdown for two empty aggregates', () => {
        expect(mergeBreakdown([], [])).toEqual([])
    })
})

describe('keyCounts', () => {
    it('coerces a driver that returns bigint counts as strings', () => {
        expect(
            keyCounts([
                { key: 'success', count: '7' },
                { key: 'failed', count: 2 },
            ])
        ).toEqual([
            { key: 'success', count: 7 },
            { key: 'failed', count: 2 },
        ])
    })
})

describe('newestEvents', () => {
    it('takes the newest N of the union across both kinds', () => {
        const result = newestEvents(
            [
                event('d1', 'deploy', '2026-12-01T10:00:00Z'),
                event('d2', 'deploy', '2026-12-03T10:00:00Z'),
            ],
            [
                event('r1', 'rollback', '2026-12-02T10:00:00Z'),
                event('r2', 'rollback', '2026-12-04T10:00:00Z'),
            ],
            3
        )

        expect(result.events.map((entry) => entry.id)).toEqual([
            'r2',
            'd2',
            'r1',
        ])
        expect(result.truncated).toBe(true)
    })

    it('does not call an exactly-full lane truncated', () => {
        const result = newestEvents(
            [event('d1', 'deploy', '2026-12-01T10:00:00Z')],
            [event('r1', 'rollback', '2026-12-02T10:00:00Z')],
            2
        )

        expect(result.events).toHaveLength(2)
        expect(result.truncated).toBe(false)
    })

    it('answers an empty lane when both reads are empty', () => {
        expect(newestEvents([], [], 300)).toEqual({
            events: [],
            truncated: false,
        })
    })
})

describe('utcDayKey', () => {
    it('formats the UTC day, not the local one', () => {
        // 23:30 on the 14th in UTC-10 is already the 15th in UTC.
        expect(utcDayKey(new Date('2026-12-15T09:30:00Z'))).toBe('2026-12-15')
        expect(utcDayKey(new Date('2026-12-15T00:00:00Z'))).toBe('2026-12-15')
        expect(utcDayKey(new Date('2026-12-14T23:59:59Z'))).toBe('2026-12-14')
    })
})
