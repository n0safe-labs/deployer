import { Effect } from 'effect'

import type { WorkloadAssertionClaims } from '@deployer/runtime-app-contracts'

import {
    ProcessEngineError,
    type ProcessEnginePortShape,
    type ProcessLogEntry,
    type ProcessTaskRunResult,
} from './runtime-app.g04.engine'
import {
    RUNTIME_APP_PROCESS_DEFAULT_POLICY,
    type RuntimeAppEventRecord,
    type RuntimeAppG04AuditEvent,
    type RuntimeAppProcessPolicy,
    type RuntimeAppProcessRecord,
    type RuntimeAppTaskRecord,
    type RuntimeJobRecord,
    type RuntimePortLeaseRecord,
    type RuntimeScheduleRecord,
    type RuntimeScheduleRunRecord,
} from './runtime-app.g04.rules'
import {
    type RuntimeAppProcessApprovalInput,
    type RuntimeAppProcessApprovalPortShape,
    type RuntimeAppProcessApprovalResult,
} from './runtime-app.process-approval.port'
import {
    type RuntimeAppCosignEnforcePortShape,
    type RuntimeAppCosignEnforceProbeResult,
} from './runtime-app.process-cosign.port'
import {
    type RuntimeAppEgressDefaultDenyPortShape,
    type RuntimeAppEgressDefaultDenyResult,
} from './runtime-app.process-egress.port'

import type { RuntimeAppG04RepositoryShape } from './runtime-app.g04.repository'


const ORG = '44444444-4444-4444-8444-444444444444'
const SERVICE = '11111111-1111-4111-8111-111111111111'
const DEPLOYMENT = '22222222-2222-4222-8222-222222222222'
const PROJECT = '33333333-3333-4333-8333-333333333333'
const ENV_ID = '55555555-5555-4555-8555-555555555555'

export const G04_TEST_IMAGE_DIGEST = `sha256:${'a'.repeat(64)}`
export const G04_TEST_IMAGE = `registry.example/app@${G04_TEST_IMAGE_DIGEST}`

export function testClaims(
    overrides: Partial<WorkloadAssertionClaims> = {}
): WorkloadAssertionClaims {
    return {
        v: 1,
        kind: 'workload-delegation',
        aud: 'runtime',
        sub: 'wl_1',
        serviceId: SERVICE,
        deploymentId: DEPLOYMENT,
        node: 'node_a',
        projectId: PROJECT,
        organizationId: ORG,
        environment: 'production',
        environmentId: ENV_ID,
        scopes: [
            'processes.read',
            'processes.write',
            'processes.exec',
            'jobs.read',
            'jobs.write',
            'schedules.read',
            'schedules.manage',
            'events.read',
            'events.publish',
        ],
        act: 'node-agent',
        jti: 'jti_1',
        requestId: 'req_1',
        traceparent: '00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01',
        iat: 1_800_000_000,
        exp: 1_800_000_060,
        ...overrides,
    }
}

export type MemoryG04State = {
    policies: Map<string, RuntimeAppProcessPolicy>
    processes: RuntimeAppProcessRecord[]
    tasks: RuntimeAppTaskRecord[]
    leases: RuntimePortLeaseRecord[]
    jobs: RuntimeJobRecord[]
    schedules: RuntimeScheduleRecord[]
    scheduleRuns: RuntimeScheduleRunRecord[]
    events: RuntimeAppEventRecord[]
    eventSequence: number
    audits: RuntimeAppG04AuditEvent[]
    workloadImage: {
        containerImage: string | null
        imageDigest: string | null
    } | null
    jobListeners: Set<() => void>
    eventListeners: Set<() => void>
    jobListenerCloseCount: number
    eventListenerCloseCount: number
}

export type MemoryG04Repository = {
    -readonly [
        K in keyof RuntimeAppG04RepositoryShape
    ]: RuntimeAppG04RepositoryShape[K]
} & {
    state: MemoryG04State
    notifyJobs(): void
    notifyEvents(): void
}

function key(claims: WorkloadAssertionClaims): string {
    return `${claims.organizationId}:${claims.serviceId}:${claims.deploymentId}:${claims.sub}`
}

function inScope(
    row: {
        organizationId: string
        serviceId: string
        deploymentId: string
        workloadId?: string | null
    },
    claims: WorkloadAssertionClaims
): boolean {
    return (
        row.organizationId === claims.organizationId &&
        row.serviceId === claims.serviceId &&
        row.deploymentId === claims.deploymentId &&
        (row.workloadId === undefined || row.workloadId === claims.sub)
    )
}

export function makeMemoryG04Repository(): MemoryG04Repository {
    const state: MemoryG04State = {
        policies: new Map(),
        processes: [],
        tasks: [],
        leases: [],
        jobs: [],
        schedules: [],
        scheduleRuns: [],
        events: [],
        eventSequence: 0,
        audits: [],
        workloadImage: {
            containerImage: G04_TEST_IMAGE,
            imageDigest: G04_TEST_IMAGE_DIGEST,
        },
        jobListeners: new Set(),
        eventListeners: new Set(),
        jobListenerCloseCount: 0,
        eventListenerCloseCount: 0,
    }

    const notifyJobs = () => {
        for (const listener of [...state.jobListeners]) listener()
    }
    const notifyEvents = () => {
        for (const listener of [...state.eventListeners]) listener()
    }

    const repository: MemoryG04Repository = {
        state,
        notifyJobs,
        notifyEvents,
        ensureProcessPolicy(claims) {
            const existing = state.policies.get(key(claims))
            if (existing !== undefined) return Promise.resolve(existing)
            const defaults = { ...RUNTIME_APP_PROCESS_DEFAULT_POLICY }
            state.policies.set(key(claims), defaults)
            return Promise.resolve(defaults)
        },
        findProcessByName(claims, name) {
            return Promise.resolve(
                state.processes.find(
                    (row) => inScope(row, claims) && row.name === name
                ) ?? null
            )
        },
        countActiveProcesses(claims) {
            return Promise.resolve(
                state.processes.filter(
                    (row) =>
                        inScope(row, claims) &&
                        (row.status === 'starting' || row.status === 'running')
                ).length
            )
        },
        countRecentProcessCreates(claims, since) {
            return Promise.resolve(
                state.processes.filter(
                    (row) =>
                        inScope(row, claims) &&
                        row.createdAt.getTime() >= since.getTime()
                ).length
            )
        },
        listProcesses(claims) {
            return Promise.resolve(
                state.processes
                    .filter((row) => inScope(row, claims))
                    .sort(
                        (a, b) =>
                            b.createdAt.getTime() - a.createdAt.getTime() ||
                            a.id.localeCompare(b.id)
                    )
            )
        },
        listAllProcessRows() {
            return Promise.resolve([...state.processes])
        },
        getProcess(claims, processId) {
            return Promise.resolve(
                state.processes.find(
                    (row) => inScope(row, claims) && row.id === processId
                ) ?? null
            )
        },
        insertProcess(row) {
            state.processes.push(row)
            return Promise.resolve(row)
        },
        updateProcess(claims, processId, patch) {
            const index = state.processes.findIndex(
                (row) => inScope(row, claims) && row.id === processId
            )
            if (index < 0) return Promise.resolve(null)
            const next = {
                ...state.processes[index],
                ...patch,
                updatedAt: patch.updatedAt ?? new Date(),
            } as RuntimeAppProcessRecord
            state.processes[index] = next
            return Promise.resolve(next)
        },
        workloadImage() {
            return Promise.resolve(state.workloadImage)
        },
        insertTask(row) {
            state.tasks.push(row)
            return Promise.resolve(row)
        },
        getTask(claims, taskId) {
            return Promise.resolve(
                state.tasks.find(
                    (row) => inScope(row, claims) && row.taskId === taskId
                ) ?? null
            )
        },
        updateTask(claims, taskId, patch) {
            const index = state.tasks.findIndex(
                (row) => inScope(row, claims) && row.taskId === taskId
            )
            if (index < 0) return Promise.resolve(null)
            const next = {
                ...state.tasks[index],
                ...patch,
                updatedAt: patch.updatedAt ?? new Date(),
            } as RuntimeAppTaskRecord
            state.tasks[index] = next
            return Promise.resolve(next)
        },
        findActivePortLease(input) {
            return Promise.resolve(
                state.leases.find(
                    (row) =>
                        row.status === 'active' &&
                        row.nodeId === input.nodeId &&
                        row.port === input.port &&
                        row.protocol === input.protocol
                ) ?? null
            )
        },
        getPortLease(claims, leaseId) {
            return Promise.resolve(
                state.leases.find(
                    (row) => inScope(row, claims) && row.id === leaseId
                ) ?? null
            )
        },
        insertPortLease(row) {
            const conflict = state.leases.find(
                (lease) =>
                    lease.status === 'active' &&
                    lease.nodeId === row.nodeId &&
                    lease.port === row.port &&
                    lease.protocol === row.protocol
            )
            if (conflict !== undefined) {
                return Promise.reject(new Error('unique conflict'))
            }
            state.leases.push(row)
            return Promise.resolve(row)
        },
        releasePortLease(claims, leaseId, now) {
            const index = state.leases.findIndex(
                (row) =>
                    inScope(row, claims) &&
                    row.id === leaseId &&
                    row.status === 'active'
            )
            if (index < 0) return Promise.resolve(null)
            const current = state.leases[index]
            if (current === undefined) return Promise.resolve(null)
            const next: RuntimePortLeaseRecord = {
                ...current,
                status: 'released' as const,
                releasedAt: now,
                updatedAt: now,
            }
            state.leases[index] = next
            return Promise.resolve(next)
        },
        gcExpiredPortLeases(now) {
            const expired: RuntimePortLeaseRecord[] = []
            state.leases = state.leases.map((row) => {
                if (
                    row.status === 'active' &&
                    row.expiresAt !== null &&
                    row.expiresAt.getTime() <= now.getTime()
                ) {
                    const next = {
                        ...row,
                        status: 'expired' as const,
                        releasedAt: now,
                        updatedAt: now,
                    }
                    expired.push(next)
                    return next
                }
                return row
            })
            return Promise.resolve(expired)
        },
        findJobByIdempotencyKey(claims, idempotencyKey) {
            return Promise.resolve(
                state.jobs.find(
                    (row) =>
                        inScope(row, claims) &&
                        row.idempotencyKey === idempotencyKey
                ) ?? null
            )
        },
        insertJob(row) {
            const conflict =
                row.idempotencyKey === null
                    ? undefined
                    : state.jobs.find(
                          (job) =>
                              job.organizationId === row.organizationId &&
                              job.serviceId === row.serviceId &&
                              job.deploymentId === row.deploymentId &&
                              job.idempotencyKey === row.idempotencyKey
                      )
            if (conflict !== undefined) {
                return Promise.reject(new Error('unique conflict'))
            }
            state.jobs.push(row)
            notifyJobs()
            return Promise.resolve(row)
        },
        getJob(claims, jobId) {
            return Promise.resolve(
                state.jobs.find(
                    (row) => inScope(row, claims) && row.id === jobId
                ) ?? null
            )
        },
        getJobById(jobId) {
            return Promise.resolve(
                state.jobs.find((row) => row.id === jobId) ?? null
            )
        },
        listJobs(claims, input) {
            return Promise.resolve(
                state.jobs
                    .filter(
                        (row) =>
                            inScope(row, claims) &&
                            (input.status === undefined ||
                                row.status === input.status)
                    )
                    .sort(
                        (a, b) =>
                            b.createdAt.getTime() - a.createdAt.getTime() ||
                            b.id.localeCompare(a.id)
                    )
                    .slice(input.offset, input.offset + input.limit)
            )
        },
        updateJob(claims, jobId, patch) {
            const index = state.jobs.findIndex(
                (row) =>
                    row.id === jobId &&
                    (claims === null || inScope(row, claims))
            )
            if (index < 0) return Promise.resolve(null)
            const next = {
                ...state.jobs[index],
                ...patch,
                updatedAt: patch.updatedAt ?? new Date(),
            } as RuntimeJobRecord
            state.jobs[index] = next
            notifyJobs()
            return Promise.resolve(next)
        },
        async markOpenAttempts() {
            // Attempt rows are covered by live SQL; the in-memory fake only
            // needs the job transition.
        },
        claimNextJob(input) {
            const candidates = state.jobs
                .filter(
                    (row) =>
                        row.status === 'queued' &&
                        row.runAt.getTime() <= input.now.getTime() &&
                        row.expiresAt.getTime() > input.now.getTime()
                )
                .sort(
                    (a, b) =>
                        a.runAt.getTime() - b.runAt.getTime() ||
                        a.createdAt.getTime() - b.createdAt.getTime()
                )
            const job = candidates[0]
            if (job === undefined) return Promise.resolve(null)
            const next: RuntimeJobRecord = {
                ...job,
                status: 'leased',
                attempts: job.attempts + 1,
                leaseOwner: input.workerId,
                leaseExpiresAt: new Date(input.now.getTime() + input.leaseMs),
                heartbeatAt: input.now,
                updatedAt: input.now,
            }
            state.jobs[state.jobs.indexOf(job)] = next
            notifyJobs()
            return Promise.resolve(next)
        },
        heartbeatJob(input) {
            const job = state.jobs.find(
                (row) =>
                    row.id === input.jobId &&
                    row.status === 'leased' &&
                    row.leaseOwner === input.workerId &&
                    row.leaseExpiresAt !== null &&
                    row.leaseExpiresAt.getTime() > input.now.getTime()
            )
            if (job === undefined) return Promise.resolve(null)
            const next: RuntimeJobRecord = {
                ...job,
                heartbeatAt: input.now,
                leaseExpiresAt: new Date(input.now.getTime() + input.leaseMs),
                updatedAt: input.now,
            }
            state.jobs[state.jobs.indexOf(job)] = next
            notifyJobs()
            return Promise.resolve(next)
        },
        completeJob(input) {
            const job = state.jobs.find(
                (row) =>
                    row.id === input.jobId &&
                    row.status === 'leased' &&
                    row.leaseOwner === input.workerId
            )
            if (job === undefined) return Promise.resolve(null)
            const next: RuntimeJobRecord = {
                ...job,
                status: 'completed',
                result: input.result,
                completedAt: input.now,
                leaseExpiresAt: null,
                updatedAt: input.now,
            }
            state.jobs[state.jobs.indexOf(job)] = next
            notifyJobs()
            return Promise.resolve(next)
        },
        failJob(input) {
            const job = state.jobs.find(
                (row) =>
                    row.id === input.jobId &&
                    row.status === 'leased' &&
                    row.leaseOwner === input.workerId
            )
            if (job === undefined) return Promise.resolve(null)
            const retry = job.attempts < job.maxAttempts
            const next: RuntimeJobRecord = {
                ...job,
                status: retry ? 'queued' : 'failed',
                error: input.error,
                leaseOwner: null,
                leaseExpiresAt: null,
                runAt: retry ? input.now : job.runAt,
                completedAt: retry ? null : input.now,
                updatedAt: input.now,
            }
            state.jobs[state.jobs.indexOf(job)] = next
            notifyJobs()
            return Promise.resolve(next)
        },
        recoverExpiredLeases(now) {
            const recovered: RuntimeJobRecord[] = []
            state.jobs = state.jobs.map((job) => {
                if (
                    job.status === 'leased' &&
                    job.leaseExpiresAt !== null &&
                    job.leaseExpiresAt.getTime() <= now.getTime()
                ) {
                    const retry = job.attempts < job.maxAttempts
                    const next: RuntimeJobRecord = {
                        ...job,
                        status: retry ? 'queued' : 'failed',
                        leaseOwner: null,
                        leaseExpiresAt: null,
                        runAt: retry ? now : job.runAt,
                        error: 'lease_expired',
                        completedAt: retry ? null : now,
                        updatedAt: now,
                    }
                    recovered.push(next)
                    return next
                }
                return job
            })
            if (recovered.length > 0) notifyJobs()
            return Promise.resolve(recovered)
        },
        expireJobs(now) {
            const expired: RuntimeJobRecord[] = []
            state.jobs = state.jobs.map((job) => {
                if (
                    (job.status === 'queued' || job.status === 'leased') &&
                    job.expiresAt.getTime() <= now.getTime()
                ) {
                    const next: RuntimeJobRecord = {
                        ...job,
                        status: 'failed',
                        error: 'ttl_expired',
                        leaseOwner: null,
                        leaseExpiresAt: null,
                        completedAt: now,
                        updatedAt: now,
                    }
                    expired.push(next)
                    return next
                }
                return job
            })
            if (expired.length > 0) notifyJobs()
            return Promise.resolve(expired)
        },
        listenJobChanges(onChange) {
            state.jobListeners.add(onChange)
            return Promise.resolve(() => {
                if (state.jobListeners.delete(onChange)) {
                    state.jobListenerCloseCount += 1
                }
                return Promise.resolve()
            })
        },
        findScheduleByName(claims, name) {
            return Promise.resolve(
                state.schedules.find(
                    (row) => inScope(row, claims) && row.name === name
                ) ?? null
            )
        },
        listSchedules(claims) {
            return Promise.resolve(
                state.schedules
                    .filter((row) => inScope(row, claims))
                    .sort((a, b) => a.name.localeCompare(b.name))
            )
        },
        getSchedule(claims, scheduleId) {
            return Promise.resolve(
                state.schedules.find(
                    (row) => inScope(row, claims) && row.id === scheduleId
                ) ?? null
            )
        },
        insertSchedule(row) {
            if (
                state.schedules.some(
                    (existing) =>
                        existing.organizationId === row.organizationId &&
                        existing.serviceId === row.serviceId &&
                        existing.deploymentId === row.deploymentId &&
                        existing.name === row.name
                )
            ) {
                return Promise.reject(new Error('unique conflict'))
            }
            state.schedules.push(row)
            return Promise.resolve(row)
        },
        updateSchedule(claims, scheduleId, expectedRowVersion, patch) {
            const index = state.schedules.findIndex(
                (row) =>
                    row.id === scheduleId &&
                    (claims === null || inScope(row, claims)) &&
                    (expectedRowVersion === null ||
                        row.rowVersion === expectedRowVersion)
            )
            if (index < 0) return Promise.resolve(null)
            const next = {
                ...state.schedules[index],
                ...patch,
                updatedAt: patch.updatedAt ?? new Date(),
            } as RuntimeScheduleRecord
            state.schedules[index] = next
            return Promise.resolve(next)
        },
        deleteSchedule(claims, scheduleId) {
            const index = state.schedules.findIndex(
                (row) => inScope(row, claims) && row.id === scheduleId
            )
            if (index < 0) return Promise.resolve(null)
            const [removed] = state.schedules.splice(index, 1)
            return Promise.resolve(removed ?? null)
        },
        listScheduleRuns(claims, scheduleId, input) {
            return Promise.resolve(
                state.scheduleRuns
                    .filter(
                        (row) =>
                            row.scheduleId === scheduleId &&
                            row.organizationId === claims.organizationId &&
                            row.serviceId === claims.serviceId &&
                            row.deploymentId === claims.deploymentId
                    )
                    .sort(
                        (a, b) =>
                            b.createdAt.getTime() - a.createdAt.getTime() ||
                            b.id.localeCompare(a.id)
                    )
                    .slice(input.offset, input.offset + input.limit)
            )
        },
        getScheduleRun(claims, scheduleId, runId) {
            return Promise.resolve(
                state.scheduleRuns.find(
                    (row) =>
                        row.id === runId &&
                        row.scheduleId === scheduleId &&
                        row.organizationId === claims.organizationId &&
                        row.serviceId === claims.serviceId &&
                        row.deploymentId === claims.deploymentId
                ) ?? null
            )
        },
        insertScheduleRun(row) {
            state.scheduleRuns.push(row)
            return Promise.resolve(row)
        },
        updateScheduleRun(runId, patch) {
            const index = state.scheduleRuns.findIndex(
                (row) => row.id === runId
            )
            if (index < 0) return Promise.resolve(null)
            const next = {
                ...state.scheduleRuns[index],
                ...patch,
                updatedAt: patch.updatedAt ?? new Date(),
            } as RuntimeScheduleRunRecord
            state.scheduleRuns[index] = next
            return Promise.resolve(next)
        },
        activeScheduleRuns(scheduleId) {
            return Promise.resolve(
                state.scheduleRuns.filter(
                    (row) =>
                        row.scheduleId === scheduleId &&
                        row.status === 'enqueued'
                )
            )
        },
        listDueSchedules(now) {
            return Promise.resolve(
                state.schedules.filter(
                    (row) =>
                        row.enabled &&
                        row.nextRunAt !== null &&
                        row.nextRunAt.getTime() <= now.getTime()
                )
            )
        },
        insertEvent(input) {
            const existing = state.events.find(
                (row) => row.eventId === input.eventId
            )
            if (existing !== undefined) {
                return Promise.resolve({ inserted: false, row: existing })
            }
            state.eventSequence += 1
            const row: RuntimeAppEventRecord = {
                sequence: state.eventSequence,
                eventId: input.eventId,
                organizationId: input.scope.organizationId,
                projectId: input.scope.projectId,
                environmentId: input.scope.environmentId,
                environment: input.scope.environment,
                serviceId: input.scope.serviceId,
                deploymentId: input.scope.deploymentId,
                workloadId: input.scope.workloadId,
                nodeId: input.scope.nodeId ?? null,
                type: input.type,
                category: input.category,
                source: input.source,
                payload: input.payload,
                publishedAt: input.publishedAt,
                createdAt: input.publishedAt,
            }
            state.events.push(row)
            notifyEvents()
            return Promise.resolve({ inserted: true, row })
        },
        getEventByEventId(eventId) {
            return Promise.resolve(
                state.events.find((row) => row.eventId === eventId) ?? null
            )
        },
        listEventsAfter(scope, cursor, options) {
            return Promise.resolve(
                state.events
                    .filter(
                        (row) =>
                            row.organizationId === scope.organizationId &&
                            row.serviceId === scope.serviceId &&
                            row.deploymentId === scope.deploymentId &&
                            (options.category === undefined ||
                                row.category === options.category) &&
                            (row.publishedAt.getTime() >
                                cursor.publishedAtMs ||
                                (row.publishedAt.getTime() ===
                                    cursor.publishedAtMs &&
                                    BigInt(row.sequence) >
                                        BigInt(
                                            /^\d+$/.test(cursor.sequence)
                                                ? cursor.sequence
                                                : '0'
                                        )))
                    )
                    .sort(
                        (a, b) =>
                            a.publishedAt.getTime() -
                                b.publishedAt.getTime() ||
                            a.sequence - b.sequence
                    )
                    .slice(0, options.limit)
            )
        },
        listRecentEvents(scope, options) {
            return Promise.resolve(
                state.events
                    .filter(
                        (row) =>
                            row.organizationId === scope.organizationId &&
                            row.serviceId === scope.serviceId &&
                            row.deploymentId === scope.deploymentId &&
                            (options.category === undefined ||
                                row.category === options.category)
                    )
                    .sort(
                        (a, b) =>
                            a.publishedAt.getTime() -
                                b.publishedAt.getTime() ||
                            a.sequence - b.sequence
                    )
                    .slice(-options.limit)
            )
        },
        listenEventChanges(onChange) {
            state.eventListeners.add(onChange)
            return Promise.resolve(() => {
                if (state.eventListeners.delete(onChange)) {
                    state.eventListenerCloseCount += 1
                }
                return Promise.resolve()
            })
        },
        recordAudit(event) {
            state.audits.push(event)
            return Promise.resolve()
        },
    }

    return repository
}

export type FakeEngine = ProcessEnginePortShape & {
    calls: string[]
    signalInputs: {
        readonly containerId: string
        readonly signal: string
    }[]
    containers: Map<
        string,
        {
            id: string
            name: string
            labels: Record<string, string>
            status: string
            user?: string
            privileged?: boolean
            readonlyRootfs?: boolean
            capDrop?: string[]
            capAdd?: string[]
            securityOpt?: string[]
            seccompProfile?: 'RuntimeDefault' | 'unconfined' | 'unknown'
            networkMode?: string
            image?: string
            health?: 'healthy' | 'unhealthy' | 'unknown' | null
        }
    >
    execResult: {
        exitCode: number
        output: string
        truncated: boolean
        timedOut: boolean
        durationMs: number
    }
    taskResult: ProcessTaskRunResult
    logs: ProcessLogEntry[]
    failCreate: boolean
    failStart: boolean
    failExec: boolean
    failLogs: boolean
    failTask: boolean
    failList: boolean
    failInspect: boolean
    failSignal: boolean
    signalInvalid: boolean
    mismatchOnCreate: boolean
    seccompOnCreate?: 'RuntimeDefault' | 'unconfined' | 'unknown' | 'missing'
    ownershipMismatchOnCreate: boolean
    occupiedPorts: Set<string>
    createInputs: { spec: unknown; name: string }[]
}

export function makeFakeEngine(): FakeEngine {
    let counter = 0
    const engine: FakeEngine = {
        calls: [],
        signalInputs: [],
        containers: new Map(),
        execResult: {
            exitCode: 0,
            output: 'ok',
            truncated: false,
            timedOut: false,
            durationMs: 5,
        },
        taskResult: {
            containerId: 'task-container',
            exitCode: 0,
            output: 'task ok',
            truncated: false,
            timedOut: false,
            durationMs: 7,
        },
        logs: [],
        failCreate: false,
        failStart: false,
        failExec: false,
        failLogs: false,
        failTask: false,
        failList: false,
        failInspect: false,
        failSignal: false,
        signalInvalid: false,
        mismatchOnCreate: false,
        ownershipMismatchOnCreate: false,
        occupiedPorts: new Set(),
        createInputs: [],
        createProcess(input) {
            engine.calls.push('createProcess')
            engine.createInputs.push({ spec: input.spec, name: input.name })
            if (engine.failCreate) {
                return Promise.reject(
                    new ProcessEngineError('unavailable', 'create failed')
                )
            }
            if (engine.ownershipMismatchOnCreate) {
                return Promise.reject(
                    new ProcessEngineError(
                        'ownership_mismatch',
                        'foreign labels'
                    )
                )
            }
            if (engine.containers.has(input.name)) {
                return Promise.reject(
                    new ProcessEngineError('conflict', 'name exists')
                )
            }
            counter += 1
            const containerId = `container_${String(counter)}`
            const spec = input.spec as {
                readonly User?: string
                readonly Image?: string
                readonly seccompProfile?: string
                readonly HostConfig?: {
                    readonly Privileged?: boolean
                    readonly ReadonlyRootfs?: boolean
                    readonly CapDrop?: string[]
                    readonly CapAdd?: string[]
                    readonly SecurityOpt?: string[]
                    readonly NetworkMode?: string
                }
            }
            const specSeccomp: 'RuntimeDefault' | 'unconfined' | 'unknown' =
                spec.seccompProfile === 'RuntimeDefault' ||
                spec.seccompProfile === 'unconfined'
                    ? spec.seccompProfile
                    : 'unknown'
            const seccompProfile =
                engine.seccompOnCreate === undefined
                    ? specSeccomp
                    : engine.seccompOnCreate === 'missing'
                      ? undefined
                      : engine.seccompOnCreate
            engine.containers.set(containerId, {
                id: containerId,
                name: input.name,
                labels: { ...input.spec.Labels },
                status: 'created',
                user: spec.User,
                privileged: engine.mismatchOnCreate
                    ? true
                    : spec.HostConfig?.Privileged,
                readonlyRootfs: spec.HostConfig?.ReadonlyRootfs,
                capDrop: spec.HostConfig?.CapDrop
                    ? [...spec.HostConfig.CapDrop]
                    : undefined,
                capAdd: spec.HostConfig?.CapAdd
                    ? [...spec.HostConfig.CapAdd]
                    : undefined,
                securityOpt: spec.HostConfig?.SecurityOpt
                    ? [...spec.HostConfig.SecurityOpt]
                    : undefined,
                seccompProfile,
                networkMode: spec.HostConfig?.NetworkMode,
                image: spec.Image,
                health: 'unknown',
            })
            return Promise.resolve({ containerId })
        },
        startProcess(containerId) {
            engine.calls.push('startProcess')
            if (engine.failStart) {
                return Promise.reject(
                    new ProcessEngineError('unavailable', 'start failed')
                )
            }
            const existing = engine.containers.get(containerId)
            if (existing === undefined) {
                return Promise.reject(
                    new ProcessEngineError('not_found', 'missing')
                )
            }
            existing.status = 'running'
            return Promise.resolve()
        },
        signalProcess(containerId, signal) {
            engine.calls.push(`signalProcess:${signal}`)
            engine.signalInputs.push({ containerId, signal })
            if (engine.failSignal) {
                return Promise.reject(
                    new ProcessEngineError('unavailable', 'signal failed')
                )
            }
            if (engine.signalInvalid) {
                return Promise.reject(
                    new ProcessEngineError('invalid', 'signal unsupported')
                )
            }
            const existing = engine.containers.get(containerId)
            if (existing === undefined) {
                return Promise.reject(
                    new ProcessEngineError('not_found', 'missing')
                )
            }
            if (signal === 'SIGTERM') {
                existing.status = 'stopped'
            } else if (signal === 'SIGKILL') {
                existing.status = 'exited'
            }
            return Promise.resolve()
        },
        inspectProcess(containerId) {
            engine.calls.push('inspectProcess')
            if (engine.failInspect) {
                return Promise.reject(
                    new ProcessEngineError('unavailable', 'inspect failed')
                )
            }
            const existing = engine.containers.get(containerId)
            if (existing === undefined) {
                return Promise.reject(
                    new ProcessEngineError('not_found', 'missing')
                )
            }
            return Promise.resolve({
                id: existing.id,
                status: existing.status,
                labels: existing.labels,
                health: existing.health ?? 'unknown',
                user: existing.user,
                privileged: existing.privileged,
                readonlyRootfs: existing.readonlyRootfs,
                capDrop: existing.capDrop,
                capAdd: existing.capAdd,
                securityOpt: existing.securityOpt,
                seccompProfile: existing.seccompProfile,
                networkMode: existing.networkMode,
                image: existing.image,
            })
        },
        removeProcess(containerId) {
            engine.calls.push('removeProcess')
            if (!engine.containers.has(containerId)) {
                return Promise.reject(
                    new ProcessEngineError('not_found', 'missing')
                )
            }
            engine.containers.delete(containerId)
            return Promise.resolve()
        },
        listChildProcesses() {
            engine.calls.push('listChildProcesses')
            if (engine.failList) {
                return Promise.reject(
                    new ProcessEngineError('unavailable', 'list failed')
                )
            }
            return Promise.resolve(
                [...engine.containers.values()].map((container) => ({
                    id: container.id,
                    name: container.name,
                    labels: container.labels,
                    status: container.status,
                }))
            )
        },
        execProcess(_containerId, input) {
            engine.calls.push('execProcess')
            if (engine.failExec) {
                return Promise.reject(
                    new ProcessEngineError('unavailable', 'exec failed')
                )
            }
            const result = { ...engine.execResult }
            if (
                Buffer.byteLength(result.output, 'utf8') > input.maxOutputBytes
            ) {
                return Promise.resolve({
                    ...result,
                    output: result.output.slice(0, input.maxOutputBytes),
                    truncated: true,
                })
            }
            return Promise.resolve(result)
        },
        logsProcess() {
            engine.calls.push('logsProcess')
            if (engine.failLogs) {
                return Promise.reject(
                    new ProcessEngineError('unavailable', 'logs failed')
                )
            }
            const entries = [...engine.logs]
            return Promise.resolve({
                async *[Symbol.asyncIterator]() {
                    await Promise.resolve()
                    for (const entry of entries) yield entry
                },
            })
        },
        runTask() {
            engine.calls.push('runTask')
            if (engine.failTask) {
                return Promise.reject(
                    new ProcessEngineError('unavailable', 'task failed')
                )
            }
            return Promise.resolve({ ...engine.taskResult })
        },
        findPortConflicts(input) {
            engine.calls.push('findPortConflicts')
            return Promise.resolve(
                engine.occupiedPorts.has(
                    `${input.nodeId}:${String(input.port)}:${input.protocol}`
                )
            )
        },
    }
    return engine
}

export function makeFakeCosignEnforcePort(
    result: RuntimeAppCosignEnforceProbeResult = {
        available: true,
        reason: null,
    }
): {
    readonly shape: RuntimeAppCosignEnforcePortShape
    readonly probeCalls: () => number
} {
    let calls = 0
    return {
        probeCalls: () => calls,
        shape: {
            probe: () => {
                calls += 1
                return Effect.succeed(result)
            },
        },
    }
}

const DEFAULT_FAKE_EGRESS_RESULT: RuntimeAppEgressDefaultDenyResult = {
    enforced: true,
    chain: 'DEPLOYER-EG-00000000',
    mode: 'none',
    serviceName: 'runtime-app-wl_1',
    nodeId: 'node_a',
    detail: 'default-deny egress chain enforced',
}

export function makeFakeEgressDefaultDenyPort(
    result: RuntimeAppEgressDefaultDenyResult = DEFAULT_FAKE_EGRESS_RESULT
): {
    readonly shape: RuntimeAppEgressDefaultDenyPortShape
    readonly calls: WorkloadAssertionClaims[]
} {
    const calls: WorkloadAssertionClaims[] = []
    return {
        calls,
        shape: {
            enforce: (claims) => {
                calls.push(claims)
                return Effect.succeed(result)
            },
        },
    }
}

export function makeFakeProcessApprovalPort(
    result:
        | RuntimeAppProcessApprovalResult
        | ((
              input: RuntimeAppProcessApprovalInput
          ) => RuntimeAppProcessApprovalResult) = { allowed: true }
): {
    readonly shape: RuntimeAppProcessApprovalPortShape
    readonly calls: RuntimeAppProcessApprovalInput[]
} {
    const calls: RuntimeAppProcessApprovalInput[] = []
    return {
        calls,
        shape: {
            requireAction: (input) => {
                calls.push(input)
                const outcome =
                    typeof result === 'function' ? result(input) : result
                return Effect.succeed(outcome)
            },
        },
    }
}
