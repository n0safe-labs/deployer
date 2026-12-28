import { describe, expect, it } from 'vitest'

import type { SetupStreamEvent } from '@deployer/contracts-entities'

import { InstallTimeline } from './install-job.timeline'

function make(): { timeline: InstallTimeline; events: SetupStreamEvent[] } {
    const events: SetupStreamEvent[] = []
    const timeline = new InstallTimeline(
        (event) => events.push(event),
        () => '2026-01-01T00:00:00.000Z'
    )
    return { timeline, events }
}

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

    it('fails the running step when provisioning died without naming one', () => {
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
