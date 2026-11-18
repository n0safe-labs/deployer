import { describe, expect, it } from 'vitest'

import {
    mergeDeploymentLogs,
    streamDiagnostics,
    streamedLogs,
    streamedStatus,
    stripAnsi,
    trimDeploymentLogs,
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

    it('breaks a timestamp tie on id so paged windows keep one order', () => {
        const same = '2026-11-17T10:00:02.000Z'
        const forward = mergeDeploymentLogs(
            [log('b', same), log('a', same)],
            []
        )
        const backward = mergeDeploymentLogs(
            [log('a', same), log('b', same)],
            []
        )

        expect(forward.map((entry) => entry.id)).toEqual(['a', 'b'])
        expect(backward.map((entry) => entry.id)).toEqual(['a', 'b'])
    })
})

describe('trimDeploymentLogs', () => {
    it('keeps the newest lines and reports how many fell off', () => {
        const logs = [
            log('a', '2026-11-17T10:00:01.000Z'),
            log('b', '2026-11-17T10:00:02.000Z'),
            log('c', '2026-11-17T10:00:03.000Z'),
        ]

        const trimmed = trimDeploymentLogs(logs, 2)

        expect(trimmed.logs.map((entry) => entry.id)).toEqual(['b', 'c'])
        expect(trimmed.trimmed).toBe(1)
        expect(trimDeploymentLogs(logs, 10)).toEqual({ logs, trimmed: 0 })
    })
})

describe('streamDiagnostics', () => {
    const now = Date.parse('2026-11-17T10:00:10.000Z')

    it('counts a forward sequence gap as dropped events', () => {
        expect(
            streamDiagnostics(
                [
                    { sequence: 1, emittedAt: '2026-11-17T10:00:09.000Z' },
                    { sequence: 4, emittedAt: '2026-11-17T10:00:10.000Z' },
                ],
                now
            )
        ).toMatchObject({ drops: 2, restarts: 0, lagMs: 0 })
    })

    it('treats a backwards sequence as a reconnect, not a drop', () => {
        const diagnostics = streamDiagnostics(
            [
                { sequence: 40 },
                { sequence: 41 },
                { sequence: 1 },
                { sequence: 2 },
            ],
            now
        )

        expect(diagnostics.restarts).toBe(1)
        expect(diagnostics.drops).toBe(0)
    })

    it('counts one reconnect when the whole run is replayed again', () => {
        const diagnostics = streamDiagnostics(
            [
                { sequence: 1 },
                { sequence: 2 },
                { sequence: 3 },
                { sequence: 1 },
                { sequence: 2 },
                { sequence: 3 },
                { sequence: 4 },
            ],
            now
        )

        expect(diagnostics.restarts).toBe(1)
        expect(diagnostics.drops).toBe(0)
    })

    it('reports the age of the newest event', () => {
        const diagnostics = streamDiagnostics(
            [
                {
                    sequence: 1,
                    emittedAt: '2026-11-17T10:00:00.000Z',
                },
                {
                    sequence: 2,
                    emittedAt: '2026-11-17T10:00:04.000Z',
                },
            ],
            now
        )

        expect(diagnostics.lagMs).toBe(6_000)
    })

    it('has no lag when no event carries a timestamp', () => {
        expect(streamDiagnostics([{ sequence: 1 }], now)).toMatchObject({
            lagMs: null,
        })
    })
})

describe('stripAnsi', () => {
    it('drops CSI colour codes without touching the text', () => {
        expect(
            stripAnsi('\u001b[0;32mok\u001b[0m \u001b[1;31mfailed\u001b[0m')
        ).toBe('ok failed')
        expect(stripAnsi('plain line')).toBe('plain line')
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
