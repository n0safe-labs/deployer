import { Effect } from 'effect'

import type { WorkloadAssertionClaims } from '@deployer/runtime-app-contracts'

import {
    ProcessEngineError,
    type ProcessEnginePortShape,
    type ProcessLogEntry,
    type ProcessTaskRunResult,
} from './runtime-app.g04.engine'
import {
    type RuntimeAppCosignEnforcePortShape,
    type RuntimeAppCosignEnforceProbeResult,
} from './runtime-app.process-cosign.port'
import {
    type RuntimeAppEgressDefaultDenyPortShape,
    type RuntimeAppEgressDefaultDenyResult,
} from './runtime-app.process-egress.port'
import {
    type RuntimeAppProcessApprovalInput,
    type RuntimeAppProcessApprovalPortShape,
    type RuntimeAppProcessApprovalResult,
} from './runtime-app.process-approval.port'
import type { RuntimeAppG04RepositoryShape } from './runtime-app.g04.repository'
import {
    RUNTIME_APP_PROCESS_DEFAULT_POLICY,
    type RuntimeAppAuditOutcome,
    type RuntimeAppEventRecord,
    type RuntimeAppG04AuditEvent,
    type RuntimeAppProcessPolicy,
    type RuntimeAppProcessRecord,
    type RuntimeAppTaskRecord,
    type RuntimeEventScope,
    type RuntimeJobRecord,
    type RuntimePortLeaseRecord,
    type RuntimeScheduleRecord,
    type RuntimeScheduleRunRecord,
} from './runtime-app.g04.rules'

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
        async ensureProcessPolicy(claims) {
            const existing = state.policies.get(key(claims))
            if (existing !== undefined) return existing
            const defaults = { ...RUNTIME_APP_PROCESS_DEFAULT_POLICY }
            state.policies.set(key(claims), defaults)
            return defaults
        },
        async findProcessByName(claims, name) {
            return (
                state.processes.find(
                    (row) => inScope(row, claims) && row.name === name
                ) ?? null
            )
        },
        async countActiveProcesses(claims) {
            return state.processes.filter(
                (row) =>
                    inScope(row, claims) &&
                    (row.status === 'starting' || row.status === 'running')
            ).length
        },
        async countRecentProcessCreates(claims, since) {
            return state.processes.filter(
                (row) =>
                    inScope(row, claims) &&
                    row.createdAt.getTime() >= since.getTime()
            ).length
        },
        async listProcesses(claims) {
            return state.processes
                .filter((row) => inScope(row, claims))
                .sort(
                    (a, b) =>
                        b.createdAt.getTime() - a.createdAt.getTime() ||
                        a.id.localeCompare(b.id)
                )
        },
        async listAllProcessRows() {
            return [...state.processes]
        },
        async getProcess(claims, processId) {
            return (
                state.processes.find(
                    (row) => inScope(row, claims) && row.id === processId
                ) ?? null
            )
        },
        async insertProcess(row) {
            state.processes.push(row)
            return row
        },
        async updateProcess(claims, processId, patch) {
            const index = state.processes.findIndex(
                (row) => inScope(row, claims) && row.id === processId
            )
            if (index < 0) return null
            const next = {
                ...state.processes[index]!,
                ...patch,
                updatedAt: patch.updatedAt ?? new Date(),
            } as RuntimeAppProcessRecord
            state.processes[index] = next
            return next
        },
        async workloadImage(claims) {
            void claims
            return state.workloadImage
        },
        async insertTask(row) {
            state.tasks.push(row)
            return row
        },
        async getTask(claims, taskId) {
            return (
                state.tasks.find(
                    (row) => inScope(row, claims) && row.taskId === taskId
                ) ?? null
            )
        },
        async updateTask(claims, taskId, patch) {
            const index = state.tasks.findIndex(
                (row) => inScope(row, claims) && row.taskId === taskId
            )
            if (index < 0) return null
            const next = {
                ...state.tasks[index]!,
                ...patch,
                updatedAt: patch.updatedAt ?? new Date(),
            } as RuntimeAppTaskRecord
            state.tasks[index] = next
            return next
        },
        async findActivePortLease(input) {
            return (
                state.leases.find(
                    (row) =>
                        row.status === 'active' &&
                        row.nodeId === input.nodeId &&
                        row.port === input.port &&
                        row.protocol === input.protocol
                ) ?? null
            )
        },
        async getPortLease(claims, leaseId) {
            return (
                state.leases.find(
                    (row) => inScope(row, claims) && row.id === leaseId
                ) ?? null
            )
        },
        async insertPortLease(row) {
            const conflict = state.leases.find(
                (lease) =>
                    lease.status === 'active' &&
                    lease.nodeId === row.nodeId &&
                    lease.port === row.port &&
                    lease.protocol === row.protocol
            )
            if (conflict !== undefined) {
                throw new Error('unique conflict')
            }
            state.leases.push(row)
            return row
        },
        async releasePortLease(claims, leaseId, now) {
            const index = state.leases.findIndex(
                (row) =>
                    inScope(row, claims) &&
                    row.id === leaseId &&
                    row.status === 'active'
            )
            if (index < 0) return null
            const next = {
                ...state.leases[index]!,
                status: 'released' as const,
                releasedAt: now,
                updatedAt: now,
            }
            state.leases[index] = next
            return next
        },
        async gcExpiredPortLeases(now) {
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
            return expired
        },
        async findJobByIdempotencyKey(claims, idempotencyKey) {
            return (
                state.jobs.find(
                    (row) =>
                        inScope(row, claims) &&
                        row.idempotencyKey === idempotencyKey
                ) ?? null
            )
        },
        async insertJob(row) {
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
                throw new Error('unique conflict')
            }
            state.jobs.push(row)
            notifyJobs()
            return row
        },
        async getJob(claims, jobId) {
            return (
                state.jobs.find(
                    (row) => inScope(row, claims) && row.id === jobId
                ) ?? null
            )
        },
        async getJobById(jobId) {
            return state.jobs.find((row) => row.id === jobId) ?? null
        },
        async listJobs(claims, input) {
            return state.jobs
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
        },
        async updateJob(claims, jobId, patch) {
            const index = state.jobs.findIndex(
                (row) =>
                    row.id === jobId &&
                    (claims === null || inScope(row, claims))
            )
            if (index < 0) return null
            const next = {
                ...state.jobs[index]!,
                ...patch,
                updatedAt: patch.updatedAt ?? new Date(),
            } as RuntimeJobRecord
            state.jobs[index] = next
            notifyJobs()
            return next
        },
        async markOpenAttempts() {
            // Attempt rows are covered by live SQL; the in-memory fake only
            // needs the job transition.
        },
        async claimNextJob(input) {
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
            if (job === undefined) return null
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
            return next
        },
        async heartbeatJob(input) {
            const job = state.jobs.find(
                (row) =>
                    row.id === input.jobId &&
                    row.status === 'leased' &&
                    row.leaseOwner === input.workerId &&
                    row.leaseExpiresAt !== null &&
                    row.leaseExpiresAt.getTime() > input.now.getTime()
            )
            if (job === undefined) return null
            const next: RuntimeJobRecord = {
                ...job,
                heartbeatAt: input.now,
                leaseExpiresAt: new Date(input.now.getTime() + input.leaseMs),
                updatedAt: input.now,
            }
            state.jobs[state.jobs.indexOf(job)] = next
            notifyJobs()
            return next
        },
        async completeJob(input) {
            const job = state.jobs.find(
                (row) =>
                    row.id === input.jobId &&
                    row.status === 'leased' &&
                    row.leaseOwner === input.workerId
            )
            if (job === undefined) return null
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
            return next
        },
        async failJob(input) {
            const job = state.jobs.find(
                (row) =>
                    row.id === input.jobId &&
                    row.status === 'leased' &&
                    row.leaseOwner === input.workerId
            )
            if (job === undefined) return null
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
            return next
        },
        async recoverExpiredLeases(now) {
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
            return recovered
        },
        async expireJobs(now) {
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
            return expired
        },
        async listenJobChanges(onChange) {
            state.jobListeners.add(onChange)
            return async () => {
                if (state.jobListeners.delete(onChange)) {
                    state.jobListenerCloseCount += 1
                }
            }
        },
        async findScheduleByName(claims, name) {
            return (
                state.schedules.find(
                    (row) => inScope(row, claims) && row.name === name
                ) ?? null
            )
        },
        async listSchedules(claims) {
            return state.schedules
                .filter((row) => inScope(row, claims))
                .sort((a, b) => a.name.localeCompare(b.name))
        },
        async getSchedule(claims, scheduleId) {
            return (
                state.schedules.find(
                    (row) => inScope(row, claims) && row.id === scheduleId
                ) ?? null
            )
        },
        async insertSchedule(row) {
            if (
                state.schedules.some(
                    (existing) =>
                        existing.organizationId === row.organizationId &&
                        existing.serviceId === row.serviceId &&
                        existing.deploymentId === row.deploymentId &&
                        existing.name === row.name
                )
            ) {
                throw new Error('unique conflict')
            }
            state.schedules.push(row)
            return row
        },
        async updateSchedule(claims, scheduleId, expectedRowVersion, patch) {
            const index = state.schedules.findIndex(
                (row) =>
                    row.id === scheduleId &&
                    (claims === null || inScope(row, claims)) &&
                    (expectedRowVersion === null ||
                        row.rowVersion === expectedRowVersion)
            )
            if (index < 0) return null
            const next = {
                ...state.schedules[index]!,
                ...patch,
                updatedAt: patch.updatedAt ?? new Date(),
            } as RuntimeScheduleRecord
            state.schedules[index] = next
            return next
        },
        async deleteSchedule(claims, scheduleId) {
            const index = state.schedules.findIndex(
                (row) => inScope(row, claims) && row.id === scheduleId
            )
            if (index < 0) return null
            const [removed] = state.schedules.splice(index, 1)
            return removed ?? null
        },
        async listScheduleRuns(claims, scheduleId, input) {
            return state.scheduleRuns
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
        },
        async getScheduleRun(claims, scheduleId, runId) {
            return (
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
        async insertScheduleRun(row) {
            state.scheduleRuns.push(row)
            return row
        },
        async updateScheduleRun(runId, patch) {
            const index = state.scheduleRuns.findIndex(
                (row) => row.id === runId
            )
            if (index < 0) return null
            const next = {
                ...state.scheduleRuns[index]!,
                ...patch,
                updatedAt: patch.updatedAt ?? new Date(),
            } as RuntimeScheduleRunRecord
            state.scheduleRuns[index] = next
            return next
        },
        async activeScheduleRuns(scheduleId) {
            return state.scheduleRuns.filter(
                (row) =>
                    row.scheduleId === scheduleId && row.status === 'enqueued'
            )
        },
        async listDueSchedules(now) {
            return state.schedules.filter(
                (row) =>
                    row.enabled &&
                    row.nextRunAt !== null &&
                    row.nextRunAt.getTime() <= now.getTime()
            )
        },
        async insertEvent(input) {
            const existing = state.events.find(
                (row) => row.eventId === input.eventId
            )
            if (existing !== undefined) {
                return { inserted: false, row: existing }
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
            return { inserted: true, row }
        },
        async getEventByEventId(eventId) {
            return state.events.find((row) => row.eventId === eventId) ?? null
        },
        async listEventsAfter(scope, cursor, options) {
            return state.events
                .filter(
                    (row) =>
                        row.organizationId === scope.organizationId &&
                        row.serviceId === scope.serviceId &&
                        row.deploymentId === scope.deploymentId &&
                        (options.category === undefined ||
                            row.category === options.category) &&
                        (row.publishedAt.getTime() > cursor.publishedAtMs ||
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
                        a.publishedAt.getTime() - b.publishedAt.getTime() ||
                        a.sequence - b.sequence
                )
                .slice(0, options.limit)
        },
        async listRecentEvents(scope, options) {
            return state.events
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
                        a.publishedAt.getTime() - b.publishedAt.getTime() ||
                        a.sequence - b.sequence
                )
                .slice(-options.limit)
        },
        async listenEventChanges(onChange) {
            state.eventListeners.add(onChange)
            return async () => {
                if (state.eventListeners.delete(onChange)) {
                    state.eventListenerCloseCount += 1
                }
            }
        },
        async recordAudit(event) {
            state.audits.push(event)
        },
    }

    return repository
}

export type FakeEngine = ProcessEnginePortShape & {
    calls: string[]
    signalInputs: Array<{
        readonly containerId: string
        readonly signal: string
    }>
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
    createInputs: Array<{ spec: unknown; name: string }>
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
        async createProcess(input) {
            engine.calls.push('createProcess')
            engine.createInputs.push({ spec: input.spec, name: input.name })
            if (engine.failCreate) {
                throw new ProcessEngineError('unavailable', 'create failed')
            }
            if (engine.ownershipMismatchOnCreate) {
                throw new ProcessEngineError(
                    'ownership_mismatch',
                    'foreign labels'
                )
            }
            if (engine.containers.has(input.name)) {
                throw new ProcessEngineError('conflict', 'name exists')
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
            return { containerId }
        },
        async startProcess(containerId) {
            engine.calls.push('startProcess')
            if (engine.failStart) {
                throw new ProcessEngineError('unavailable', 'start failed')
            }
            const existing = engine.containers.get(containerId)
            if (existing === undefined) {
                throw new ProcessEngineError('not_found', 'missing')
            }
            existing.status = 'running'
        },
        async signalProcess(containerId, signal) {
            engine.calls.push(`signalProcess:${signal}`)
            engine.signalInputs.push({ containerId, signal })
            if (engine.failSignal) {
                throw new ProcessEngineError('unavailable', 'signal failed')
            }
            if (engine.signalInvalid) {
                throw new ProcessEngineError('invalid', 'signal unsupported')
            }
            const existing = engine.containers.get(containerId)
            if (existing === undefined) {
                throw new ProcessEngineError('not_found', 'missing')
            }
            if (signal === 'SIGTERM') {
                existing.status = 'stopped'
            } else if (signal === 'SIGKILL') {
                existing.status = 'exited'
            }
        },
        async inspectProcess(containerId) {
            engine.calls.push('inspectProcess')
            if (engine.failInspect) {
                throw new ProcessEngineError('unavailable', 'inspect failed')
            }
            const existing = engine.containers.get(containerId)
            if (existing === undefined) {
                throw new ProcessEngineError('not_found', 'missing')
            }
            return {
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
            }
        },
        async removeProcess(containerId) {
            engine.calls.push('removeProcess')
            if (!engine.containers.has(containerId)) {
                throw new ProcessEngineError('not_found', 'missing')
            }
            engine.containers.delete(containerId)
        },
        async listChildProcesses() {
            engine.calls.push('listChildProcesses')
            if (engine.failList) {
                throw new ProcessEngineError('unavailable', 'list failed')
            }
            return [...engine.containers.values()].map((container) => ({
                id: container.id,
                name: container.name,
                labels: container.labels,
                status: container.status,
            }))
        },
        async execProcess(_containerId, input) {
            engine.calls.push('execProcess')
            if (engine.failExec) {
                throw new ProcessEngineError('unavailable', 'exec failed')
            }
            const result = { ...engine.execResult }
            if (
                Buffer.byteLength(result.output, 'utf8') > input.maxOutputBytes
            ) {
                return {
                    ...result,
                    output: result.output.slice(0, input.maxOutputBytes),
                    truncated: true,
                }
            }
            return result
        },
        async logsProcess() {
            engine.calls.push('logsProcess')
            if (engine.failLogs) {
                throw new ProcessEngineError('unavailable', 'logs failed')
            }
            const entries = [...engine.logs]
            return {
                async *[Symbol.asyncIterator]() {
                    for (const entry of entries) yield entry
                },
            }
        },
        async runTask() {
            engine.calls.push('runTask')
            if (engine.failTask) {
                throw new ProcessEngineError('unavailable', 'task failed')
            }
            return { ...engine.taskResult }
        },
        async findPortConflicts(input) {
            engine.calls.push('findPortConflicts')
            return engine.occupiedPorts.has(
                `${input.nodeId}:${input.port}:${input.protocol}`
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
