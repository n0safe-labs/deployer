import { describe, expect, it } from 'vitest'

import * as jobsModule from './index'
import {
    jobQueueDeadLetterSchema,
    jobQueueJobSchema,
    jobQueueScheduleInputSchema,
    jobQueueScheduleSchema,
    jobsInternalContract,
} from './index'

const NOW = '2026-12-21T10:00:00.000Z'

const job = {
    id: 'job-1',
    queue: 'deployments',
    kind: 'deploy',
    status: 'queued',
    idempotencyKey: 'idem-1',
    payload: { deploymentId: 'dep-1' },
    priority: 0,
    attempts: 0,
    maxAttempts: 5,
    availableAt: NOW,
    workerId: null,
    lockToken: null,
    leaseExpiresAt: null,
    lastHeartbeatAt: null,
    startedAt: null,
    completedAt: null,
    lastError: null,
    result: null,
    scheduleId: null,
    scheduledFor: null,
    metadata: null,
    createdAt: NOW,
    updatedAt: NOW,
} as const

const deadLetter = {
    id: 'dl-1',
    jobId: 'job-1',
    queue: 'deployments',
    kind: 'deploy',
    payload: { deploymentId: 'dep-1' },
    reason: 'max_attempts_exceeded',
    attempts: 5,
    maxAttempts: 5,
    lastError: 'boom',
    movedAt: NOW,
    replayCount: 0,
    lastReplayAt: null,
    metadata: null,
} as const

const schedule = {
    id: 'sched-1',
    queue: 'deployments',
    name: 'nightly',
    kind: 'deploy',
    payload: {},
    scheduleKind: 'cron',
    expression: '0 2 * * *',
    timezone: 'UTC',
    enabled: true,
    nextRunAt: NOW,
    lastRunAt: null,
    createdAt: NOW,
    updatedAt: NOW,
} as const

describe('jobs internal contract', () => {
    it('parses a representative job', () => {
        const parsed = jobQueueJobSchema.parse(job)
        expect(parsed.status).toBe('queued')
        expect(parsed.payload).toEqual({ deploymentId: 'dep-1' })
    })

    it('parses a representative dead letter', () => {
        const parsed = jobQueueDeadLetterSchema.parse(deadLetter)
        expect(parsed.reason).toBe('max_attempts_exceeded')
        expect(parsed.replayCount).toBe(0)
    })

    it('parses a representative schedule', () => {
        const parsed = jobQueueScheduleSchema.parse(schedule)
        expect(parsed.scheduleKind).toBe('cron')
        expect(parsed.enabled).toBe(true)
    })

    it('rejects an invalid job status', () => {
        expect(() =>
            jobQueueJobSchema.parse({ ...job, status: 'pending' })
        ).toThrow()
    })

    it('rejects an invalid dead-letter reason', () => {
        expect(() =>
            jobQueueDeadLetterSchema.parse({ ...deadLetter, reason: 'bogus' })
        ).toThrow()
    })

    it('parses schedule input', () => {
        const parsed = jobQueueScheduleInputSchema.parse({
            queue: 'deployments',
            name: 'nightly',
            kind: 'deploy',
            payload: { env: 'prod' },
            schedule: { kind: 'interval', expression: '5m', timezone: 'UTC' },
            enabled: true,
        })
        expect(parsed.schedule.kind).toBe('interval')
        expect(parsed.schedule.expression).toBe('5m')
    })

    it('exposes exactly the internal procedures and nested routers', () => {
        expect(Object.keys(jobsInternalContract)).toEqual([
            'enqueue',
            'claim',
            'heartbeat',
            'complete',
            'fail',
            'cancel',
            'get',
            'list',
            'reap',
            'deadLetters',
            'schedules',
        ])
        expect(Object.keys(jobsInternalContract.deadLetters)).toEqual([
            'list',
            'replay',
        ])
        expect(Object.keys(jobsInternalContract.schedules)).toEqual([
            'upsert',
            'list',
            'delete',
        ])
    })

    it('has no public router', () => {
        expect('jobsContract' in jobsModule).toBe(false)
        expect(jobsInternalContract).not.toHaveProperty('public')
    })
})
