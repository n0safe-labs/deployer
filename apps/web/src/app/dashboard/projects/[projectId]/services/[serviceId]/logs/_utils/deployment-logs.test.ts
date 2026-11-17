import { describe, expect, it } from 'vitest'

import {
    mergeDeploymentLogs,
    streamedLogs,
    streamedStatus,
} from './deployment-logs'

const log = (id: string, timestamp: string, message = id) => ({
    id,
    deploymentId: '0190d000-0000-7000-8000-000000000001',
    level: 'info' as const,
    message,
    phase: null,
    step: null,
    service: null,
    stage: null,
    correlationId: null,
    traceId: null,
    spanId: null,
    metadata: null,
    timestamp,
})

describe('mergeDeploymentLogs', () => {
    it('deduplicates a replayed id and orders by timestamp', () => {
        const merged = mergeDeploymentLogs(
            [log('b', '2026-11-17T10:00:02.000Z', 'second')],
            [
                log('b', '2026-11-17T10:00:02.000Z', 'second'),
                log('c', '2026-11-17T10:00:03.000Z', 'third'),
                log('a', '2026-11-17T10:00:01.000Z', 'first'),
            ]
        )

        expect(merged.map((entry) => entry.id)).toEqual(['a', 'b', 'c'])
        expect(merged).toHaveLength(3)
    })
})

describe('streamedLogs', () => {
    it('keeps only logAppended payloads', () => {
        const first = log('a', '2026-11-17T10:00:01.000Z')
        expect(
            streamedLogs([
                { type: 'statusChanged' },
                { type: 'logAppended', log: first },
            ])
        ).toEqual([first])
    })
})

describe('streamedStatus', () => {
    it('returns the newest status event, else the fallback', () => {
        expect(
            streamedStatus(
                [
                    { type: 'statusChanged', status: 'building' },
                    { type: 'logAppended' },
                    { type: 'statusChanged', status: 'deploying' },
                ],
                'pending'
            )
        ).toBe('deploying')
        expect(streamedStatus([{ type: 'logAppended' }], 'pending')).toBe(
            'pending'
        )
    })
})
