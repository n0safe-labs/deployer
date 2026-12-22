import { oc } from '@orpc/contract'
import { OpenAPIGenerator } from '@orpc/openapi'
import { ZodToJsonSchemaConverter } from '@orpc/zod'
import { describe, expect, it } from 'vitest'

import {
    RUNTIME_EVENT_CURSOR_PREFIX,
    RUNTIME_EVENT_ID_MAX_LENGTH,
    RUNTIME_EVENT_LIFECYCLE_TAIL_DEFAULT,
    RUNTIME_EVENT_LIFECYCLE_TAIL_MAX,
    RUNTIME_EVENT_PAYLOAD_MAX_BYTES,
    RUNTIME_EVENT_TYPE_MAX_LENGTH,
    RUNTIME_JOB_AWAIT_TIMEOUT_DEFAULT_MS,
    RUNTIME_JOB_AWAIT_TIMEOUT_MAX_MS,
    RUNTIME_JOB_AWAIT_TIMEOUT_MIN_MS,
    RUNTIME_JOB_MAX_ATTEMPTS_DEFAULT,
    RUNTIME_JOB_MAX_ATTEMPTS_MAX,
    RUNTIME_JOB_NAME_MAX_LENGTH,
    RUNTIME_JOB_PAYLOAD_MAX_BYTES,
    RUNTIME_JOB_TIMEOUT_DEFAULT_MS,
    RUNTIME_JOB_TIMEOUT_MAX_MS,
    RUNTIME_JOB_TIMEOUT_MIN_MS,
    RUNTIME_JOB_TTL_DEFAULT_SECONDS,
    RUNTIME_JOB_TTL_MAX_SECONDS,
    RUNTIME_JOB_TTL_MIN_SECONDS,
    RUNTIME_PROCESS_EXEC_DEFAULT_MAX_OUTPUT_BYTES,
    RUNTIME_PROCESS_EXEC_MAX_OUTPUT_BYTES,
    RUNTIME_PROCESS_EXEC_TIMEOUT_DEFAULT_MS,
    RUNTIME_PROCESS_EXEC_TIMEOUT_MAX_MS,
    RUNTIME_PROCESS_EXEC_TIMEOUT_MIN_MS,
    RUNTIME_PROCESS_LOGS_LIMIT_DEFAULT,
    RUNTIME_PROCESS_LOGS_LIMIT_MAX,
    RUNTIME_PROCESS_NAME_MAX_LENGTH,
    RUNTIME_PROCESS_TASK_OUTPUT_DEFAULT_BYTES,
    RUNTIME_PROCESS_TASK_OUTPUT_MAX_BYTES,
    RUNTIME_PROCESS_TASK_OUTPUT_MIN_BYTES,
    RUNTIME_PROCESS_TASK_TIMEOUT_DEFAULT_MS,
    RUNTIME_PROCESS_TASK_TIMEOUT_MAX_MS,
    RUNTIME_PROCESS_TASK_TIMEOUT_MIN_MS,
    RUNTIME_PROCESS_TASK_TTL_DEFAULT_SECONDS,
    RUNTIME_PROCESS_TASK_TTL_MAX_SECONDS,
    RUNTIME_PROCESS_TASK_TTL_MIN_SECONDS,
    RUNTIME_PROCESS_TTL_DEFAULT_SECONDS,
    RUNTIME_PROCESS_TTL_MAX_SECONDS,
    RUNTIME_PROCESS_TTL_MIN_SECONDS,
    RUNTIME_SCHEDULE_COMMAND_MAX_ARGS,
    RUNTIME_SCHEDULE_DESCRIPTION_MAX_LENGTH,
    RUNTIME_SCHEDULE_EXPRESSION_MAX_LENGTH,
    RUNTIME_SCHEDULE_NAME_MAX_LENGTH,
    RUNTIME_SCHEDULE_RUNS_LIMIT_DEFAULT,
    RUNTIME_SCHEDULE_RUNS_LIMIT_MAX,
    RUNTIME_SCOPE_CATALOGUE,
    RUNTIME_SERVED_FEATURES,
    compareRuntimeEventCursors,
    decodeRuntimeEventCursor,
    domainAppEventsLifecycleContract,
    domainAppEventsPublishContract,
    domainAppJobsListContract,
    domainAppProcessesListContract,
    domainAppSchedulesListContract,
    encodeRuntimeEventCursor,
    runtimeDomainAppContract,
    runtimeEventPublishInputSchema,
    runtimeEventPublishSchema,
    runtimeEventTypeSchema,
    runtimeJobAwaitInputSchema,
    runtimeJobEnqueueInputSchema,
    runtimeJobsListQuerySchema,
    runtimeLifecycleEventSchema,
    runtimeLifecycleStreamQuerySchema,
    runtimeProcedureFeature,
    runtimeProcedureForPath,
    runtimeProcedureRegistry,
    runtimeProcessCreateInputSchema,
    runtimeProcessExecInputSchema,
    runtimeProcessHealthSchema,
    runtimeProcessLogsQuerySchema,
    runtimeProcessPolicySchema,
    runtimeProcessPolicyUpdateInputSchema,
    runtimeProcessSignalSchema,
    runtimeProcessTaskInputSchema,
    runtimeScheduleActionInputSchema,
    runtimeScheduleCreateInputSchema,
    runtimeScheduleRunsListQuerySchema,
    runtimeScheduleUpdateInputSchema,
    runtimeScopeSchema,
} from '../index'

const NOW = '2026-01-01T00:00:00.000Z'
const UUID = '00000000-0000-4000-8000-000000000001'

describe('G04 process schemas', () => {
    it('freezes process bounds', () => {
        expect(RUNTIME_PROCESS_NAME_MAX_LENGTH).toBe(63)
        expect(RUNTIME_PROCESS_TTL_MIN_SECONDS).toBe(60)
        expect(RUNTIME_PROCESS_TTL_MAX_SECONDS).toBe(86400)
        expect(RUNTIME_PROCESS_TTL_DEFAULT_SECONDS).toBe(3600)
        expect(RUNTIME_PROCESS_EXEC_TIMEOUT_MIN_MS).toBe(100)
        expect(RUNTIME_PROCESS_EXEC_TIMEOUT_MAX_MS).toBe(30000)
        expect(RUNTIME_PROCESS_EXEC_TIMEOUT_DEFAULT_MS).toBe(10000)
        expect(RUNTIME_PROCESS_EXEC_MAX_OUTPUT_BYTES).toBe(65536)
        expect(RUNTIME_PROCESS_EXEC_DEFAULT_MAX_OUTPUT_BYTES).toBe(65536)
        expect(RUNTIME_PROCESS_TASK_TTL_MIN_SECONDS).toBe(30)
        expect(RUNTIME_PROCESS_TASK_TTL_MAX_SECONDS).toBe(3600)
        expect(RUNTIME_PROCESS_TASK_TTL_DEFAULT_SECONDS).toBe(600)
        expect(RUNTIME_PROCESS_TASK_TIMEOUT_MIN_MS).toBe(100)
        expect(RUNTIME_PROCESS_TASK_TIMEOUT_MAX_MS).toBe(30000)
        expect(RUNTIME_PROCESS_TASK_TIMEOUT_DEFAULT_MS).toBe(10000)
        expect(RUNTIME_PROCESS_TASK_OUTPUT_MIN_BYTES).toBe(256)
        expect(RUNTIME_PROCESS_TASK_OUTPUT_MAX_BYTES).toBe(262144)
        expect(RUNTIME_PROCESS_TASK_OUTPUT_DEFAULT_BYTES).toBe(65536)
        expect(RUNTIME_PROCESS_LOGS_LIMIT_DEFAULT).toBe(100)
        expect(RUNTIME_PROCESS_LOGS_LIMIT_MAX).toBe(500)
    })

    it('validates process create input, strict keys and image digest', () => {
        const image = `ghcr.io/deployer/api@sha256:${'a'.repeat(64)}`
        expect(
            runtimeProcessCreateInputSchema.parse({
                name: ' worker-1 ',
                image,
                command: ['node', 'server.js'],
                env: { NODE_ENV: 'production' },
            })
        ).toEqual({
            name: 'worker-1',
            image,
            command: ['node', 'server.js'],
            env: { NODE_ENV: 'production' },
            ttlSeconds: 3600,
        })
        for (const extra of [
            { ports: ['8080:8080'] },
            { mounts: ['/tmp:/tmp'] },
            { network: 'host' },
            { dockerSocket: '/var/run/docker.sock' },
        ]) {
            expect(
                runtimeProcessCreateInputSchema.safeParse({
                    image,
                    command: ['true'],
                    ...extra,
                }).success
            ).toBe(false)
        }
        for (const badImage of [
            'ghcr.io/deployer/api:latest',
            `ghcr.io/deployer/api@sha256:${'a'.repeat(63)}`,
            `ghcr.io/deployer/api@sha256:${'A'.repeat(64)}`,
            'ghcr.io/deployer/api@sha256:nothex',
        ]) {
            expect(
                runtimeProcessCreateInputSchema.safeParse({
                    image: badImage,
                    command: ['true'],
                }).success
            ).toBe(false)
        }
        expect(
            runtimeProcessCreateInputSchema.safeParse({
                name: 'x'.repeat(33),
                image,
                command: ['true'],
            }).success
        ).toBe(false)
        expect(
            runtimeProcessCreateInputSchema.safeParse({
                name: '-bad',
                image,
                command: ['true'],
            }).success
        ).toBe(false)
        expect(
            runtimeProcessCreateInputSchema.safeParse({
                image,
                command: ['true'],
                ttlSeconds: 59,
            }).success
        ).toBe(false)
        expect(
            runtimeProcessCreateInputSchema.safeParse({
                image,
                command: ['true'],
                ttlSeconds: 86401,
            }).success
        ).toBe(false)
    })

    it('validates exec, task and logs inputs', () => {
        expect(
            runtimeProcessExecInputSchema.parse({
                processId: UUID,
                command: ['ls', '-la'],
            })
        ).toEqual({
            processId: UUID,
            command: ['ls', '-la'],
            timeoutMs: 10000,
            maxOutputBytes: 65536,
        })
        expect(
            runtimeProcessExecInputSchema.safeParse({
                processId: UUID,
                command: ['ls'],
                extra: true,
            }).success
        ).toBe(false)
        expect(
            runtimeProcessTaskInputSchema.parse({
                command: ['echo', 'hi'],
            })
        ).toEqual({
            command: ['echo', 'hi'],
            timeoutMs: 10000,
            ttlSeconds: 600,
            maxOutputBytes: 65536,
        })
        expect(
            runtimeProcessTaskInputSchema.safeParse({
                command: ['true'],
                image: 'ghcr.io/deployer/api@sha256:abc',
            }).success
        ).toBe(false)
        expect(runtimeProcessLogsQuerySchema.parse({})).toEqual({
            tail: 100,
            limit: 100,
        })
        expect(
            runtimeProcessLogsQuerySchema.parse({
                after: 'log_1',
                tail: '0',
                limit: '500',
            })
        ).toEqual({ after: 'log_1', tail: 0, limit: 500 })
        expect(
            runtimeProcessLogsQuerySchema.safeParse({ limit: '501' }).success
        ).toBe(false)
    })
})

describe('G04 job schemas', () => {
    it('freezes job bounds', () => {
        expect(RUNTIME_JOB_NAME_MAX_LENGTH).toBe(128)
        expect(RUNTIME_JOB_PAYLOAD_MAX_BYTES).toBe(64 * 1024)
        expect(RUNTIME_JOB_MAX_ATTEMPTS_DEFAULT).toBe(3)
        expect(RUNTIME_JOB_MAX_ATTEMPTS_MAX).toBe(10)
        expect(RUNTIME_JOB_TTL_MIN_SECONDS).toBe(30)
        expect(RUNTIME_JOB_TTL_MAX_SECONDS).toBe(7 * 24 * 3600)
        expect(RUNTIME_JOB_TTL_DEFAULT_SECONDS).toBe(3600)
        expect(RUNTIME_JOB_TIMEOUT_MIN_MS).toBe(100)
        expect(RUNTIME_JOB_TIMEOUT_MAX_MS).toBe(300000)
        expect(RUNTIME_JOB_TIMEOUT_DEFAULT_MS).toBe(30000)
        expect(RUNTIME_JOB_AWAIT_TIMEOUT_MIN_MS).toBe(100)
        expect(RUNTIME_JOB_AWAIT_TIMEOUT_MAX_MS).toBe(30000)
        expect(RUNTIME_JOB_AWAIT_TIMEOUT_DEFAULT_MS).toBe(5000)
    })

    it('validates enqueue, await and list query inputs', () => {
        expect(
            runtimeJobEnqueueInputSchema.parse({ name: 'send-email' })
        ).toEqual({
            name: 'send-email',
            payload: {},
            maxAttempts: 3,
            timeoutMs: 30000,
            ttlSeconds: 3600,
        })
        expect(
            runtimeJobEnqueueInputSchema.safeParse({
                name: 'send-email',
                payload: { to: 'a@b.test' },
                maxAttempts: 10,
                timeoutMs: 300000,
                ttlSeconds: 604800,
            }).success
        ).toBe(true)
        expect(
            runtimeJobEnqueueInputSchema.safeParse({
                name: 'send-email',
                maxAttempts: 11,
            }).success
        ).toBe(false)
        expect(
            runtimeJobEnqueueInputSchema.safeParse({
                name: 'send-email',
                ttlSeconds: 29,
            }).success
        ).toBe(false)
        expect(
            runtimeJobEnqueueInputSchema.safeParse({
                name: 'send-email',
                image: 'nope',
            }).success
        ).toBe(false)
        expect(runtimeJobAwaitInputSchema.parse({})).toEqual({
            timeoutMs: 5000,
        })
        expect(runtimeJobAwaitInputSchema.safeParse({ extra: 1 }).success).toBe(
            false
        )
        expect(runtimeJobsListQuerySchema.parse({})).toEqual({ limit: 50 })
        expect(
            runtimeJobsListQuerySchema.parse({
                status: 'queued',
                limit: '25',
                cursor: 'cur_1',
            })
        ).toEqual({ status: 'queued', limit: 25, cursor: 'cur_1' })
        expect(
            runtimeJobsListQuerySchema.safeParse({ limit: '101' }).success
        ).toBe(false)
    })
})

describe('G04 schedule schemas', () => {
    it('freezes schedule bounds', () => {
        expect(RUNTIME_SCHEDULE_NAME_MAX_LENGTH).toBe(100)
        expect(RUNTIME_SCHEDULE_DESCRIPTION_MAX_LENGTH).toBe(500)
        expect(RUNTIME_SCHEDULE_EXPRESSION_MAX_LENGTH).toBe(128)
        expect(RUNTIME_SCHEDULE_COMMAND_MAX_ARGS).toBe(32)
        expect(RUNTIME_SCHEDULE_RUNS_LIMIT_DEFAULT).toBe(50)
        expect(RUNTIME_SCHEDULE_RUNS_LIMIT_MAX).toBe(100)
    })

    it('validates cron/interval create, update and action inputs', () => {
        expect(
            runtimeScheduleCreateInputSchema.parse({
                name: 'nightly',
                kind: 'cron',
                expression: '0 2 * * *',
            })
        ).toEqual({
            name: 'nightly',
            kind: 'cron',
            expression: '0 2 * * *',
            overlap: 'skip',
            command: [],
            placement: 'docker',
        })
        expect(
            runtimeScheduleCreateInputSchema.safeParse({
                name: 'every-5m',
                kind: 'interval',
                expression: '300',
                timezone: 'UTC',
                description: 'every five minutes',
                overlap: 'replace',
                command: ['node', 'job.js'],
                placement: 'kubernetes',
            }).success
        ).toBe(true)
        expect(
            runtimeScheduleCreateInputSchema.safeParse({
                name: 'monthly',
                kind: 'cron',
                expression: '0 0 1 * *',
            }).success
        ).toBe(true)
        expect(
            runtimeScheduleCreateInputSchema.safeParse({
                name: 'bad',
                kind: 'cron',
                expression: '0 0 1 * *',
                extra: true,
            }).success
        ).toBe(false)
        expect(
            runtimeScheduleCreateInputSchema.safeParse({
                name: 'x'.repeat(RUNTIME_SCHEDULE_NAME_MAX_LENGTH + 1),
                kind: 'cron',
                expression: '* * * * *',
            }).success
        ).toBe(false)
        expect(
            runtimeScheduleUpdateInputSchema.parse({
                description: null,
                timezone: null,
                rowVersion: 3,
            })
        ).toEqual({ description: null, timezone: null, rowVersion: 3 })
        expect(
            runtimeScheduleUpdateInputSchema.safeParse({ rowVersion: 0 })
                .success
        ).toBe(false)
        expect(
            runtimeScheduleUpdateInputSchema.safeParse({ overlap: 'nope' })
                .success
        ).toBe(false)
        expect(runtimeScheduleActionInputSchema.parse({})).toEqual({})
        expect(
            runtimeScheduleActionInputSchema.safeParse({
                rowVersion: 2,
            }).success
        ).toBe(true)
        expect(
            runtimeScheduleActionInputSchema.safeParse({ extra: 1 }).success
        ).toBe(false)
        expect(runtimeScheduleRunsListQuerySchema.parse({})).toEqual({
            limit: 50,
        })
        expect(
            runtimeScheduleRunsListQuerySchema.parse({
                limit: '100',
                cursor: 'c1',
            })
        ).toEqual({ limit: 100, cursor: 'c1' })
        expect(
            runtimeScheduleRunsListQuerySchema.safeParse({ limit: '101' })
                .success
        ).toBe(false)
    })
})

describe('G04 event schemas and cursors', () => {
    it('freezes event bounds and validates namespaced types', () => {
        expect(RUNTIME_EVENT_ID_MAX_LENGTH).toBe(128)
        expect(RUNTIME_EVENT_TYPE_MAX_LENGTH).toBe(160)
        expect(RUNTIME_EVENT_PAYLOAD_MAX_BYTES).toBe(16 * 1024)
        expect(RUNTIME_EVENT_LIFECYCLE_TAIL_DEFAULT).toBe(100)
        expect(RUNTIME_EVENT_LIFECYCLE_TAIL_MAX).toBe(500)
        expect(RUNTIME_EVENT_CURSOR_PREFIX).toBe('evt_')
        for (const type of [
            'app.deploy.completed',
            'app.job.run_started',
            'app.a.b.c.d.e.f',
        ]) {
            expect(runtimeEventTypeSchema.safeParse(type).success).toBe(true)
        }
        for (const type of [
            'deploy.completed',
            'app.Foo.bar',
            'app.foo',
            'app.foo bar.baz',
            'custom.event',
        ]) {
            expect(runtimeEventTypeSchema.safeParse(type).success).toBe(false)
        }
    })

    it('validates publish input, reserved categories and output', () => {
        expect(
            runtimeEventPublishInputSchema.parse({
                eventId: 'evt-1',
                type: 'app.deploy.completed',
            })
        ).toEqual({
            eventId: 'evt-1',
            type: 'app.deploy.completed',
            category: 'custom',
            payload: {},
        })
        expect(
            runtimeEventPublishInputSchema.safeParse({
                eventId: 'evt-1',
                type: 'app.deploy.completed',
                category: 'lifecycle',
                payload: { ok: true },
                occurredAt: NOW,
            }).success
        ).toBe(true)
        for (const category of ['child', 'job', 'schedule']) {
            expect(
                runtimeEventPublishInputSchema.safeParse({
                    eventId: 'evt-1',
                    type: 'app.deploy.completed',
                    category,
                }).success
            ).toBe(false)
        }
        expect(
            runtimeEventPublishInputSchema.safeParse({
                eventId: 'bad id',
                type: 'app.deploy.completed',
            }).success
        ).toBe(false)
        expect(
            runtimeEventPublishInputSchema.safeParse({
                eventId: 'evt-1',
                type: 'app.deploy.completed',
                extra: true,
            }).success
        ).toBe(false)
        expect(
            runtimeEventPublishSchema.safeParse({
                eventId: 'evt-1',
                type: 'app.deploy.completed',
                category: 'custom',
                accepted: true,
                replayed: false,
                publishedAt: NOW,
            }).success
        ).toBe(true)
        expect(
            runtimeEventPublishSchema.safeParse({
                eventId: 'evt-1',
                type: 'app.deploy.completed',
                category: 'custom',
                accepted: false,
                replayed: false,
                publishedAt: NOW,
            }).success
        ).toBe(false)
        expect(
            runtimeLifecycleEventSchema.safeParse({
                eventId: 'evt-1',
                sequence: '10',
                type: 'app.deploy.completed',
                category: 'job',
                source: 'job',
                serviceId: 'svc_1',
                deploymentId: 'dep_1',
                environment: 'production',
                payload: {},
                publishedAt: NOW,
            }).success
        ).toBe(true)
        expect(runtimeLifecycleStreamQuerySchema.parse({})).toEqual({
            tail: 100,
        })
        expect(
            runtimeLifecycleStreamQuerySchema.parse({
                after: 'evt_cursor',
                tail: '0',
                category: 'child',
            })
        ).toEqual({
            after: 'evt_cursor',
            tail: 0,
            category: 'child',
        })
        expect(
            runtimeLifecycleStreamQuerySchema.safeParse({ tail: '501' }).success
        ).toBe(false)
    })

    it('encodes, decodes and compares lifecycle event cursors', () => {
        const publishedAt = '2026-01-01T00:00:00.000Z'
        const raw = encodeRuntimeEventCursor({
            sequence: 10,
            publishedAt,
        })
        expect(raw.startsWith('evt_')).toBe(true)
        expect(decodeRuntimeEventCursor(raw)).toEqual({
            sequence: '10',
            publishedAtMs: Date.parse(publishedAt),
        })
        const dateRaw = encodeRuntimeEventCursor({
            sequence: 'abc',
            publishedAt: new Date(publishedAt),
        })
        expect(decodeRuntimeEventCursor(dateRaw)?.sequence).toBe('abc')
        expect(decodeRuntimeEventCursor('hist_bad')).toBeNull()
        expect(decodeRuntimeEventCursor('evt_')).toBeNull()
        expect(decodeRuntimeEventCursor('evt_!!!')).toBeNull()
        expect(
            decodeRuntimeEventCursor(
                `evt_${Buffer.from('not-json').toString('base64url')}`
            )
        ).toBeNull()
        expect(
            decodeRuntimeEventCursor(
                `evt_${Buffer.from(JSON.stringify(['not-a-date', '1'])).toString('base64url')}`
            )
        ).toBeNull()
        expect(
            decodeRuntimeEventCursor(
                `evt_${Buffer.from(JSON.stringify([publishedAt, ''])).toString('base64url')}`
            )
        ).toBeNull()
        expect(
            compareRuntimeEventCursors(
                { sequence: '2', publishedAtMs: 1 },
                { sequence: '10', publishedAtMs: 1 }
            )
        ).toBeLessThan(0)
        expect(
            compareRuntimeEventCursors(
                { sequence: 'b', publishedAtMs: 1 },
                { sequence: 'a', publishedAtMs: 1 }
            )
        ).toBeGreaterThan(0)
        expect(
            compareRuntimeEventCursors(
                { sequence: '1', publishedAtMs: 2 },
                { sequence: '99', publishedAtMs: 1 }
            )
        ).toBeGreaterThan(0)
    })
})

describe('H02 process hardening schemas', () => {
    it('validates health, policy, policy update and signal inputs', () => {
        expect(
            runtimeProcessHealthSchema.parse({
                status: 'healthy',
                source: 'engine',
                checkedAt: NOW,
                reason: null,
            })
        ).toEqual({
            status: 'healthy',
            source: 'engine',
            checkedAt: NOW,
            reason: null,
        })
        expect(
            runtimeProcessHealthSchema.safeParse({
                status: 'degraded',
                source: 'engine',
                checkedAt: null,
                reason: null,
            }).success
        ).toBe(false)
        const policy = {
            maxChildren: 8,
            createRateLimitPerMinute: 10,
            killSwitch: false,
            execEnabled: true,
            execRequiresApproval: false,
            taskCommandAllowlist: null,
            maxCpuNano: 1_000_000_000,
            maxMemoryBytes: 536_870_912,
            runAsUid: 1000,
            runAsGid: 1000,
            privileged: false,
            capabilitiesDrop: ['ALL'],
            capabilitiesAdd: [],
            readonlyRootfs: true,
            noNewPrivileges: true,
            seccompProfile: 'RuntimeDefault',
            revision: 1,
        }
        expect(runtimeProcessPolicySchema.parse(policy)).toEqual(policy)
        expect(
            runtimeProcessPolicySchema.safeParse({
                ...policy,
                seccompProfile: 'Unconfined',
            }).success
        ).toBe(false)
        expect(
            runtimeProcessPolicyUpdateInputSchema.parse({
                maxChildren: 4,
                revision: 2,
            })
        ).toEqual({ maxChildren: 4, revision: 2 })
        expect(
            runtimeProcessPolicyUpdateInputSchema.safeParse({}).success
        ).toBe(false)
        expect(
            runtimeProcessPolicyUpdateInputSchema.safeParse({ extra: true })
                .success
        ).toBe(false)
        expect(
            runtimeProcessSignalSchema.safeParse({ signal: 'SIGTERM' }).success
        ).toBe(true)
        expect(
            runtimeProcessSignalSchema.safeParse({ signal: 'SIGBOGUS' }).success
        ).toBe(false)
    })
})

describe('G04 procedure registry', () => {
    const expected = [
        [
            'processes.list',
            'GET',
            '/v1/processes',
            'processes',
            'processes.read',
            false,
            false,
        ],
        [
            'processes.get',
            'GET',
            '/v1/processes/{processId}',
            'processes',
            'processes.read',
            false,
            false,
        ],
        [
            'processes.create',
            'POST',
            '/v1/processes',
            'processes',
            'processes.write',
            true,
            false,
        ],
        [
            'processes.stop',
            'POST',
            '/v1/processes/{processId}/stop',
            'processes',
            'processes.write',
            true,
            false,
        ],
        [
            'processes.restart',
            'POST',
            '/v1/processes/{processId}/restart',
            'processes',
            'processes.write',
            true,
            false,
        ],
        [
            'processes.policy.get',
            'GET',
            '/v1/processes/policy',
            'processes',
            'processes.read',
            false,
            false,
        ],
        [
            'processes.policy.update',
            'POST',
            '/v1/processes/policy',
            'processes',
            'processes.write',
            true,
            false,
        ],
        [
            'processes.start',
            'POST',
            '/v1/processes/{processId}/start',
            'processes',
            'processes.write',
            true,
            false,
        ],
        [
            'processes.signal',
            'POST',
            '/v1/processes/{processId}/signal',
            'processes',
            'processes.write',
            true,
            false,
        ],
        [
            'processes.logs',
            'GET',
            '/v1/processes/{processId}/logs',
            'processes',
            'processes.read',
            false,
            true,
        ],
        [
            'processes.exec',
            'POST',
            '/v1/processes/exec',
            'processes',
            'processes.exec',
            true,
            false,
        ],
        [
            'processes.tasks.run',
            'POST',
            '/v1/processes/tasks',
            'processes',
            'processes.write',
            true,
            false,
        ],
        [
            'processes.tasks.get',
            'GET',
            '/v1/processes/tasks/{taskId}',
            'processes',
            'processes.read',
            false,
            false,
        ],
        ['jobs.list', 'GET', '/v1/jobs', 'jobs', 'jobs.read', false, false],
        [
            'jobs.get',
            'GET',
            '/v1/jobs/{jobId}',
            'jobs',
            'jobs.read',
            false,
            false,
        ],
        ['jobs.create', 'POST', '/v1/jobs', 'jobs', 'jobs.write', true, false],
        [
            'jobs.await',
            'POST',
            '/v1/jobs/{jobId}/await',
            'jobs',
            'jobs.read',
            false,
            false,
        ],
        [
            'jobs.cancel',
            'DELETE',
            '/v1/jobs/{jobId}',
            'jobs',
            'jobs.write',
            true,
            false,
        ],
        [
            'schedules.list',
            'GET',
            '/v1/schedules',
            'schedules',
            'schedules.read',
            false,
            false,
        ],
        [
            'schedules.get',
            'GET',
            '/v1/schedules/{scheduleId}',
            'schedules',
            'schedules.read',
            false,
            false,
        ],
        [
            'schedules.create',
            'POST',
            '/v1/schedules',
            'schedules',
            'schedules.manage',
            true,
            false,
        ],
        [
            'schedules.update',
            'POST',
            '/v1/schedules/{scheduleId}/update',
            'schedules',
            'schedules.manage',
            true,
            false,
        ],
        [
            'schedules.delete',
            'DELETE',
            '/v1/schedules/{scheduleId}',
            'schedules',
            'schedules.manage',
            true,
            false,
        ],
        [
            'schedules.pause',
            'POST',
            '/v1/schedules/{scheduleId}/pause',
            'schedules',
            'schedules.manage',
            true,
            false,
        ],
        [
            'schedules.resume',
            'POST',
            '/v1/schedules/{scheduleId}/resume',
            'schedules',
            'schedules.manage',
            true,
            false,
        ],
        [
            'schedules.runNow',
            'POST',
            '/v1/schedules/{scheduleId}/run-now',
            'schedules',
            'schedules.manage',
            true,
            false,
        ],
        [
            'schedules.runs',
            'GET',
            '/v1/schedules/{scheduleId}/runs',
            'schedules',
            'schedules.read',
            false,
            false,
        ],
        [
            'schedules.getRun',
            'GET',
            '/v1/schedules/{scheduleId}/runs/{runId}',
            'schedules',
            'schedules.read',
            false,
            false,
        ],
        [
            'events.publish',
            'POST',
            '/v1/events',
            'events',
            'events.publish',
            true,
            false,
        ],
        [
            'events.lifecycle',
            'GET',
            '/v1/events/lifecycle',
            'events',
            'events.read',
            false,
            true,
        ],
    ] as const

    it('registers all G04 procedures with exact metadata and path lookup', () => {
        expect(expected).toHaveLength(30)
        for (const [
            id,
            method,
            path,
            feature,
            scope,
            mutation,
            stream,
        ] of expected) {
            const entry = runtimeProcedureRegistry.find(
                (candidate) => candidate.id === id
            )
            expect(entry, id).toBeDefined()
            expect(entry).toMatchObject({
                id,
                action: id,
                method,
                path,
                feature,
                scope,
                servedBy: 'runtime',
            })
            expect(
                entry !== undefined && 'mutation' in entry
                    ? entry.mutation
                    : undefined
            ).toBe(mutation ? true : undefined)
            expect(
                entry !== undefined && 'stream' in entry
                    ? entry.stream
                    : undefined
            ).toBe(stream ? true : undefined)
            expect(runtimeProcedureForPath(path, method)?.id).toBe(id)
            expect(runtimeProcedureForPath(`/api${path}`, method)?.id).toBe(id)
        }
        for (const feature of ['processes', 'jobs', 'schedules', 'events']) {
            expect(RUNTIME_SERVED_FEATURES).toContain(feature)
        }
        for (const scope of [
            'processes.read',
            'processes.write',
            'processes.exec',
            'jobs.read',
            'jobs.write',
            'schedules.read',
            'schedules.manage',
            'events.read',
            'events.publish',
        ]) {
            expect(RUNTIME_SCOPE_CATALOGUE).toContain(scope)
            expect(runtimeScopeSchema.options).toContain(scope)
        }
    })

    it('resolves exact static and parameterized routes by method', () => {
        expect(runtimeProcedureForPath('/v1/processes/exec', 'POST')?.id).toBe(
            'processes.exec'
        )
        expect(runtimeProcedureForPath('/v1/processes/policy', 'GET')?.id).toBe(
            'processes.policy.get'
        )
        expect(
            runtimeProcedureForPath('/v1/processes/policy', 'POST')?.id
        ).toBe('processes.policy.update')
        expect(
            runtimeProcedureForPath(`/v1/processes/${UUID}/start`, 'POST')?.id
        ).toBe('processes.start')
        expect(
            runtimeProcedureForPath(`/v1/processes/${UUID}/signal`, 'POST')?.id
        ).toBe('processes.signal')
        expect(runtimeProcedureForPath('/v1/processes/tasks', 'POST')?.id).toBe(
            'processes.tasks.run'
        )
        expect(
            runtimeProcedureForPath(`/v1/processes/tasks/${UUID}`, 'GET')?.id
        ).toBe('processes.tasks.get')
        expect(
            runtimeProcedureForPath(`/v1/processes/${UUID}/stop`, 'POST')?.id
        ).toBe('processes.stop')
        expect(
            runtimeProcedureForPath(`/v1/processes/${UUID}/restart`, 'POST')?.id
        ).toBe('processes.restart')
        expect(
            runtimeProcedureForPath(`/v1/processes/${UUID}/logs`, 'GET')?.id
        ).toBe('processes.logs')
        expect(runtimeProcedureForPath(`/v1/jobs/${UUID}`, 'DELETE')?.id).toBe(
            'jobs.cancel'
        )
        expect(runtimeProcedureForPath(`/v1/jobs/${UUID}`, 'GET')?.id).toBe(
            'jobs.get'
        )
        expect(
            runtimeProcedureForPath(`/v1/jobs/${UUID}/await`, 'POST')?.id
        ).toBe('jobs.await')
        expect(
            runtimeProcedureForPath(`/v1/schedules/${UUID}/update`, 'POST')?.id
        ).toBe('schedules.update')
        expect(
            runtimeProcedureForPath(`/v1/schedules/${UUID}`, 'DELETE')?.id
        ).toBe('schedules.delete')
        expect(
            runtimeProcedureForPath(`/v1/schedules/${UUID}`, 'GET')?.id
        ).toBe('schedules.get')
        expect(
            runtimeProcedureForPath(`/v1/schedules/${UUID}/run-now`, 'POST')?.id
        ).toBe('schedules.runNow')
        expect(
            runtimeProcedureForPath(`/v1/schedules/${UUID}/runs/${UUID}`, 'GET')
                ?.id
        ).toBe('schedules.getRun')
        expect(runtimeProcedureForPath('/v1/events/lifecycle', 'GET')?.id).toBe(
            'events.lifecycle'
        )
        expect(runtimeProcedureForPath('/v1/events', 'POST')?.id).toBe(
            'events.publish'
        )
        for (const [path, feature] of [
            ['/v1/processes/anything/deep', 'processes'],
            ['/api/v1/processes/anything/deep', 'processes'],
            ['/v1/jobs/anything/deep', 'jobs'],
            ['/api/v1/jobs/anything/deep', 'jobs'],
            ['/v1/schedules/anything/deep', 'schedules'],
            ['/api/v1/schedules/anything/deep', 'schedules'],
            ['/v1/events/anything/deep', 'events'],
            ['/api/v1/events/anything/deep', 'events'],
        ] as const) {
            expect(runtimeProcedureFeature(path)).toBe(feature)
        }
    })
})

describe('G04 domain contracts and OpenAPI', () => {
    it('exposes all G04 domain contract keys', () => {
        expect(Object.keys(runtimeDomainAppContract)).toEqual(
            expect.arrayContaining([
                'processesList',
                'processesGet',
                'processesCreate',
                'processesStop',
                'processesRestart',
                'processesLogs',
                'processesExec',
                'processesTaskRun',
                'processesTaskGet',
                'jobsList',
                'jobsGet',
                'jobsCreate',
                'jobsAwait',
                'jobsCancel',
                'schedulesList',
                'schedulesGet',
                'schedulesCreate',
                'schedulesUpdate',
                'schedulesDelete',
                'schedulesPause',
                'schedulesResume',
                'schedulesRunNow',
                'schedulesRuns',
                'schedulesRunGet',
                'eventsPublish',
                'eventsLifecycle',
            ])
        )
        expect(domainAppProcessesListContract).toBeDefined()
        expect(domainAppJobsListContract).toBeDefined()
        expect(domainAppSchedulesListContract).toBeDefined()
        expect(domainAppEventsPublishContract).toBeDefined()
        expect(domainAppEventsLifecycleContract).toBeDefined()
    })

    const generator = new OpenAPIGenerator({
        converters: [new ZodToJsonSchemaConverter()],
    })
    const base = {
        base: { info: { title: 'Deployer runtime', version: '1' } },
    }

    it('generates all domain paths with path and query parameters', async () => {
        const domainOpenApi = (await generator.generate(
            oc.router({ runtime: runtimeDomainAppContract }),
            base
        )) as unknown as Record<string, any>

        for (const path of [
            '/app/v1/runtime/processes',
            '/app/v1/runtime/processes/{processId}',
            '/app/v1/runtime/processes/{processId}/stop',
            '/app/v1/runtime/processes/{processId}/restart',
            '/app/v1/runtime/processes/{processId}/logs',
            '/app/v1/runtime/processes/exec',
            '/app/v1/runtime/processes/policy',
            '/app/v1/runtime/processes/{processId}/start',
            '/app/v1/runtime/processes/{processId}/signal',
            '/app/v1/runtime/processes/tasks',
            '/app/v1/runtime/processes/tasks/{taskId}',
            '/app/v1/runtime/jobs',
            '/app/v1/runtime/jobs/{jobId}',
            '/app/v1/runtime/jobs/{jobId}/await',
            '/app/v1/runtime/schedules',
            '/app/v1/runtime/schedules/{scheduleId}',
            '/app/v1/runtime/schedules/{scheduleId}/update',
            '/app/v1/runtime/schedules/{scheduleId}/pause',
            '/app/v1/runtime/schedules/{scheduleId}/resume',
            '/app/v1/runtime/schedules/{scheduleId}/run-now',
            '/app/v1/runtime/schedules/{scheduleId}/runs',
            '/app/v1/runtime/schedules/{scheduleId}/runs/{runId}',
            '/app/v1/runtime/events',
            '/app/v1/runtime/events/lifecycle',
        ]) {
            expect(domainOpenApi.paths?.[path], path).toBeDefined()
        }

        const paramNames = (operation: { parameters?: unknown[] }) =>
            (operation.parameters ?? []).map(
                (parameter) =>
                    `${(parameter as { in: string }).in}:${(parameter as { name: string }).name}`
            )

        expect(
            paramNames(
                domainOpenApi.paths['/app/v1/runtime/processes/{processId}'].get
            )
        ).toEqual(expect.arrayContaining(['path:processId']))
        expect(
            paramNames(
                domainOpenApi.paths[
                    '/app/v1/runtime/processes/{processId}/logs'
                ].get
            )
        ).toEqual(
            expect.arrayContaining([
                'path:processId',
                'query:after',
                'query:tail',
                'query:limit',
            ])
        )
        expect(
            paramNames(
                domainOpenApi.paths['/app/v1/runtime/jobs/{jobId}'].delete
            )
        ).toEqual(expect.arrayContaining(['path:jobId']))
        const scheduleUpdate =
            domainOpenApi.paths['/app/v1/runtime/schedules/{scheduleId}/update']
                .post
        expect(paramNames(scheduleUpdate)).toEqual(
            expect.arrayContaining(['path:scheduleId'])
        )
        expect(scheduleUpdate.requestBody).toBeDefined()
        expect(
            paramNames(
                domainOpenApi.paths[
                    '/app/v1/runtime/schedules/{scheduleId}/runs'
                ].get
            )
        ).toEqual(
            expect.arrayContaining([
                'path:scheduleId',
                'query:limit',
                'query:cursor',
            ])
        )
        expect(
            paramNames(
                domainOpenApi.paths[
                    '/app/v1/runtime/schedules/{scheduleId}/runs/{runId}'
                ].get
            )
        ).toEqual(expect.arrayContaining(['path:scheduleId', 'path:runId']))
        expect(
            paramNames(
                domainOpenApi.paths['/app/v1/runtime/events/lifecycle'].get
            )
        ).toEqual(
            expect.arrayContaining([
                'query:after',
                'query:tail',
                'query:category',
            ])
        )
    })
})
