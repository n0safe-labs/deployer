import { describe, expect, it } from 'vitest'

import type { SetupStreamEvent } from '@deployer/contracts-entities'

import {
    buildTasksFromEvents,
    isPipelineComplete,
    isSetupRunFinished,
    taskCounts,
} from './tasks'

const ts = '2026-01-01T00:00:00.000Z'
let seq = 0

const step = (
    id: string,
    status: 'pending' | 'in_progress' | 'completed' | 'failed' | 'skipped',
    logs: string[] = []
) => ({ id, title: `Title of ${id}`, status, logs }) as never

const snapshot = (...steps: unknown[]): SetupStreamEvent => ({
    type: 'snapshot',
    seq: seq++,
    ts,
    steps: steps as never,
})
const log = (stepId: string, line: string): SetupStreamEvent => ({
    type: 'log',
    stepId: stepId as never,
    line,
    seq: seq++,
    ts,
})
const completed: SetupStreamEvent = {
    type: 'completed',
    result: {
        nodeId: '00000000-0000-4000-8000-000000000000',
        strategy: 'local',
        databaseUrl: 'postgresql://x',
        completedAt: ts,
    },
}

describe('buildTasksFromEvents', () => {
    it('renders only what the stream announced', () => {
        expect(buildTasksFromEvents([])).toEqual([])
    })

    it('merges snapshots from two producers instead of replacing', () => {
        const tasks = buildTasksFromEvents([
            snapshot(step('start_api', 'completed')),
            snapshot(step('provision_database', 'in_progress')),
        ])
        expect(tasks.map((task) => [task.id, task.status])).toEqual([
            ['start_api', 'done'],
            ['provision_database', 'running'],
        ])
    })

    it('puts the ingress swap last whoever announced it first', () => {
        const tasks = buildTasksFromEvents([
            snapshot(step('promote_ingress', 'pending')),
            snapshot(
                step('run_migrations', 'pending'),
                step('finalize', 'pending')
            ),
        ])
        expect(tasks.map((task) => task.id)).toEqual([
            'run_migrations',
            'finalize',
            'promote_ingress',
        ])
    })

    it('appends log lines and keeps them when a snapshot carries none', () => {
        const tasks = buildTasksFromEvents([
            snapshot(step('run_migrations', 'in_progress')),
            log('run_migrations', 'applying 0001'),
            snapshot(step('run_migrations', 'completed')),
        ])
        expect(tasks[0]).toMatchObject({
            status: 'done',
            logs: ['applying 0001'],
        })
    })

    it('retires setup-owned steps once the API has taken over', () => {
        const tasks = buildTasksFromEvents([
            snapshot(step('promote_ingress', 'in_progress')),
            snapshot(step('provision_database', 'completed')),
        ])
        expect(
            tasks.find((task) => task.id === 'promote_ingress')?.status
        ).toBe('done')
    })

    it('keeps a failed step failed', () => {
        const tasks = buildTasksFromEvents([
            snapshot(step('promote_ingress', 'failed')),
            snapshot(step('provision_database', 'completed')),
        ])
        expect(
            tasks.find((task) => task.id === 'promote_ingress')?.status
        ).toBe('error')
    })
})

describe('isSetupRunFinished', () => {
    it('is finished on an error', () => {
        expect(isSetupRunFinished([{ type: 'error', message: 'boom' }])).toBe(
            true
        )
    })

    it('is not finished on `completed` while a step is still pending', () => {
        expect(
            isSetupRunFinished([
                snapshot(
                    step('finalize', 'completed'),
                    step('verify_platform', 'in_progress')
                ),
                completed,
            ])
        ).toBe(false)
    })

    it('is finished on `completed` once every announced step is done', () => {
        expect(
            isSetupRunFinished([
                snapshot(
                    step('finalize', 'completed'),
                    step('promote_ingress', 'completed')
                ),
                completed,
            ])
        ).toBe(true)
    })

    it('is not finished before a terminal event', () => {
        expect(
            isSetupRunFinished([snapshot(step('finalize', 'completed'))])
        ).toBe(false)
    })
})

describe('isPipelineComplete and taskCounts', () => {
    it('needs at least one step, all done', () => {
        expect(isPipelineComplete([])).toBe(false)
        const tasks = buildTasksFromEvents([
            snapshot(step('a', 'completed'), step('b', 'in_progress')),
        ])
        expect(isPipelineComplete(tasks)).toBe(false)
        expect(taskCounts(tasks)).toEqual({ done: 1, total: 2 })
    })
})

describe('a skipped step', () => {
    it('counts as done, so a run that skipped one can finish', () => {
        const events = [
            snapshot(
                step('ensure_empty', 'skipped'),
                step('run_migrations', 'completed'),
                step('seed_initial_data', 'completed')
            ),
            completed,
        ]
        const tasks = buildTasksFromEvents(events)
        expect(tasks.find((task) => task.id === 'ensure_empty')?.status).toBe(
            'done'
        )
        expect(isPipelineComplete(tasks)).toBe(true)
        expect(isSetupRunFinished(events)).toBe(true)
    })

    it('does not hide a step that is still pending', () => {
        const events = [
            snapshot(
                step('ensure_empty', 'skipped'),
                step('run_migrations', 'pending')
            ),
            completed,
        ]
        expect(isSetupRunFinished(events)).toBe(false)
    })
})
