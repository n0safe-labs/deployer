import { describe, expect, it } from 'vitest'

import type { DeploymentLog } from '@deployer/contracts-entities'

import {
    liveStatus,
    logPhases,
    mergeLogs,
    runTimeline,
    shortRunId,
} from './run'

const AT = '2026-01-01T10:00:00.000Z'
const BUILD_AT = '2026-01-01T10:00:10.000Z'
const BUILD_DONE = '2026-01-01T10:02:40.000Z'

type RunFixture = Parameters<typeof runTimeline>[0]

function run(over: Partial<RunFixture> = {}): RunFixture {
    return {
        status: 'success',
        createdAt: AT,
        buildStartedAt: null,
        buildCompletedAt: null,
        deployStartedAt: null,
        deployCompletedAt: null,
        errorMessage: null,
        progress: null,
        ...over,
    }
}

function log(over: Partial<DeploymentLog>): DeploymentLog {
    return {
        id: '00000000-0000-4000-8000-000000000001',
        deploymentId: '00000000-0000-4000-8000-000000000000',
        level: 'info',
        message: 'line',
        phase: null,
        step: null,
        service: null,
        stage: null,
        correlationId: null,
        traceId: null,
        spanId: null,
        metadata: null,
        timestamp: AT,
        ...over,
    }
}

describe('shortRunId', () => {
    it('prints the first eight characters', () => {
        expect(shortRunId('0197f3d2-aaaa-7bbb-8ccc-dddddddddddd')).toBe(
            '0197f3d2'
        )
    })
})

describe('liveStatus', () => {
    it('keeps the loaded status when nothing streamed', () => {
        expect(liveStatus([], 'building')).toBe('building')
    })

    it('takes the newest streamed status', () => {
        expect(
            liveStatus(
                [
                    { type: 'statusChanged', status: 'deploying' },
                    { type: 'logAppended' },
                    { type: 'statusChanged', status: 'success' },
                ],
                'building'
            )
        ).toBe('success')
    })

    it('ignores a value the contract does not know', () => {
        expect(
            liveStatus([{ type: 'statusChanged', status: 'exploded' }], 'building')
        ).toBe('building')
    })
})

describe('mergeLogs', () => {
    it('dedupes by id and orders by timestamp', () => {
        const early = log({
            id: '00000000-0000-4000-8000-0000000000e1',
            timestamp: '2026-01-01T10:00:00.000Z',
        })
        const late = log({
            id: '00000000-0000-4000-8000-0000000000e2',
            timestamp: '2026-01-01T10:00:30.000Z',
        })
        const merged = mergeLogs([[late]], [early, late])
        expect(merged.map((entry) => entry.id)).toEqual([early.id, late.id])
    })
})

describe('logPhases', () => {
    it('lists distinct recorded phases in first-seen order', () => {
        expect(
            logPhases([
                log({ phase: 'building' }),
                log({ phase: null }),
                log({ phase: 'deploying' }),
                log({ phase: 'building' }),
            ])
        ).toEqual(['building', 'deploying'])
    })
})

describe('runTimeline', () => {
    it('records no phase the run never started', () => {
        expect(runTimeline(run()).map((entry) => entry.label)).toEqual([
            'Queued',
            'Outcome',
        ])
    })

    it('marks a finished phase done and carries its recorded duration', () => {
        const entries = runTimeline(
            run({
                buildStartedAt: BUILD_AT,
                buildCompletedAt: BUILD_DONE,
            })
        )
        const build = entries.find((entry) => entry.label === 'Build')
        expect(build?.state).toBe('ok')
        expect(build?.detail).toBe('took 2m 30s')
    })

    it('does not animate a phase of a failed run', () => {
        const entries = runTimeline(
            run({
                status: 'failed',
                errorMessage: 'build failed',
                buildStartedAt: BUILD_AT,
                buildCompletedAt: null,
            })
        )
        const build = entries.find((entry) => entry.label === 'Build')
        expect(build?.state).toBe('failed')
        expect(entries.some((entry) => entry.state === 'pending')).toBe(false)
        expect(entries.at(-1)?.detail).toBe('build failed')
    })

    it('marks a phase still open on a running run pending', () => {
        const entries = runTimeline(
            run({
                status: 'building',
                buildStartedAt: BUILD_AT,
                buildCompletedAt: null,
            })
        )
        expect(entries.find((entry) => entry.label === 'Build')?.state).toBe(
            'pending'
        )
    })

    it('keeps a cancelled outcome neutral instead of failed', () => {
        const entries = runTimeline(
            run({ status: 'cancelled', buildStartedAt: BUILD_AT })
        )
        const outcome = entries.at(-1)
        expect(outcome?.tone).toBe('neutral')
        expect(outcome?.detail).toContain('Cancelled')
    })

    it('says no timestamp was recorded instead of inventing one', () => {
        const entries = runTimeline(run({ status: 'building' }))
        expect(entries.at(-1)?.at).toBeNull()
    })
})
