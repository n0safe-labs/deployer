import { describe, expect, it } from 'vitest'

import type { SetupStreamEvent } from '@deployer/contracts-entities'

import { applyInstallLine, InstallTimeline } from './install-job.timeline'

function make(): { timeline: InstallTimeline; events: SetupStreamEvent[] } {
    const events: SetupStreamEvent[] = []
    const timeline = new InstallTimeline(
        (event) => events.push(event),
        () => '2026-01-01T00:00:00.000Z'
    )
    return { timeline, events }
}

const identity = (text: string): string => text

function lastSnapshot(events: SetupStreamEvent[]) {
    const snapshot = [...events].reverse().find((e) => e.type === 'snapshot')
    if (snapshot?.type !== 'snapshot') throw new Error('no snapshot emitted')
    return snapshot
}

describe('InstallTimeline', () => {
    it('announces the six steps with the ids the API used', () => {
        const { timeline, events } = make()
        timeline.stepDetails()
        timeline.begin()
        const ids = events.flatMap((e) =>
            e.type === 'step_detail' ? [e.stepId] : []
        )
        expect(ids).toEqual([
            'provision_database',
            'ensure_empty',
            'run_migrations',
            'seed_initial_data',
            'register_node',
            'finalize',
        ])
        expect(
            lastSnapshot(events).steps.every((s) => s.status === 'pending')
        ).toBe(true)
    })

    it('puts the detail in the log before the status that carries it', () => {
        const { timeline, events } = make()
        applyInstallLine(
            timeline,
            {
                type: 'step',
                id: 'run_migrations',
                status: 'in_progress',
                detail: 'applying',
            },
            identity
        )
        expect(events.map((e) => e.type)).toEqual(['log', 'snapshot'])
        const step = lastSnapshot(events).steps.find(
            (s) => s.id === 'run_migrations'
        )
        expect(step).toMatchObject({
            status: 'in_progress',
            logs: ['applying'],
        })
    })

    it('maps a failed step to the step error and a log line to a log event', () => {
        const { timeline, events } = make()
        applyInstallLine(
            timeline,
            { type: 'log', stepId: 'ensure_empty', line: 'checking' },
            identity
        )
        applyInstallLine(
            timeline,
            {
                type: 'step',
                id: 'ensure_empty',
                status: 'failed',
                detail: 'not empty',
            },
            identity
        )
        expect(events[0]).toMatchObject({ type: 'log', line: 'checking' })
        expect(
            lastSnapshot(events).steps.find((s) => s.id === 'ensure_empty')
        ).toMatchObject({ status: 'failed', error: 'not empty' })
    })

    it('redacts everything that reaches the stream', () => {
        const { timeline, events } = make()
        const redact = (text: string): string => text.replace('hunter22', '***')
        applyInstallLine(
            timeline,
            { type: 'log', stepId: 'seed_initial_data', line: 'pw hunter22' },
            redact
        )
        applyInstallLine(
            timeline,
            {
                type: 'failed',
                stepId: 'seed_initial_data',
                reason: 'bad hunter22',
            },
            redact
        )
        expect(JSON.stringify(events)).not.toContain('hunter22')
    })

    it('fails the running step when the job died without naming one', () => {
        const { timeline, events } = make()
        timeline.setStatus('run_migrations', 'in_progress')
        timeline.failFallback('crashed')
        expect(
            lastSnapshot(events).steps.find((s) => s.id === 'run_migrations')
        ).toMatchObject({ status: 'failed', error: 'crashed' })
    })

    it('does not add a second failure when one is already named', () => {
        const { timeline, events } = make()
        timeline.setStatus('ensure_empty', 'failed', 'not empty')
        const before = events.length
        timeline.failFallback('exited')
        expect(events).toHaveLength(before)
    })

    it('emits a completed event for a local install', () => {
        const { timeline, events } = make()
        timeline.completed({ nodeId: 'n', databaseUrl: 'postgres://db/app' })
        expect(events[0]).toMatchObject({
            type: 'completed',
            result: { nodeId: 'n', strategy: 'local' },
        })
    })
})
