import { Context, Effect, Exit } from 'effect'

import type {
    BuildAttestationInsert,
    BuildAttestationRow,
    BuildSandboxJobInsert,
    BuildSandboxJobRow,
    BuildWorkerRow,
} from '@deployer/schema/global/runtime/build-sandbox'

import { RuntimeDb, RuntimeDatabasePort } from '../../core/database/runtime-db'

import {
    BUILD_SANDBOX_DEPENDENCY,
    BUILD_SANDBOX_MANUAL_PATH,
    BUILD_SANDBOX_STORE_DEPENDENCY,
    BUILD_SANDBOX_STORE_MANUAL_PATH,
    BuildAttestationInvalid,
    BuildEgressPolicyInvalid,
    BuildJobLeaseLost,
    BuildSandboxDispatchRefused,
    BuildSandboxStoreUnavailable,
    BuildWorkerCapabilityMissing,
    BuildWorkerIsolationViolation,
    BuildWorkerUnavailable,
} from './build-sandbox.errors'
import {
    BuildAttestationSignerPort,
    BuildSandboxClockPort,
} from './build-sandbox.ports'
import { BuildSandboxRepository } from './build-sandbox.repository'
import {
    BUILDER_MEMBER_KIND,
    MAX_BUILD_JOB_ATTEMPTS,
    assertBuilderIsolation,
    assertJobLeaseHeld,
    buildAttestationStatementHash,
    buildEgressPolicyHash,
    canonicalJson,
    isTerminalBuildJobStatus,
    normalizeBuilderCapabilities,
    planBuildJobDispatch,
    selectBuilderWorker,
    validateBuildEgressPolicy,
    type BuildAttestationExpected,
    type BuildAttestationStatement,
    type BuildEgressPolicyInput,
    type BuilderIsolationSpec,
} from './build-sandbox.rules'

const MAX_PAYLOAD_BYTES = 256 * 1024
const MAX_RESULT_BYTES = 256 * 1024
const NODE_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9_.:-]{0,127}$/
const LABEL_KEY_PATTERN = /^[A-Za-z0-9][A-Za-z0-9_./-]{0,127}$/
function hasForbiddenLabelValue(value: string): boolean {
    return value.includes('\r') || value.includes('\n') || value.includes('\u0000')
}
const DEFAULT_REQUIRED_CAPABILITIES = ['buildkit-rootless'] as const

export type RegisterBuilderInput = BuilderIsolationSpec & {
    readonly organizationId: string
    readonly nodeId: string
    readonly memberKind: string
    readonly displayName?: string | null
    readonly capabilities: readonly string[]
    readonly status?: 'online' | 'offline'
    readonly buildkitVersion?: string | null
    readonly endpoint?: string | null
    readonly labels?: Readonly<Record<string, string>>
    readonly maxJobs?: number
    readonly activeJobs?: number
}

export type HeartbeatWorkerInput = BuilderIsolationSpec & {
    readonly organizationId: string
    readonly capabilities?: readonly string[]
    readonly status?: 'online' | 'draining' | 'offline'
    readonly activeJobs?: number
    readonly buildkitVersion?: string | null
    readonly endpoint?: string | null
    readonly labels?: Readonly<Record<string, string>>
}

export type EnqueueBuildJobInput = {
    readonly organizationId: string
    readonly buildAttemptId: string
    readonly serviceId?: string | null
    readonly deploymentId?: string | null
    readonly priority?: number
    readonly payload: Readonly<Record<string, unknown>>
    readonly egressPolicy: BuildEgressPolicyInput
}

export type BuildSandboxDispatchOptions = {
    readonly organizationId: string
    readonly requiredCapabilities?: readonly string[]
    readonly labels?: Readonly<Record<string, string>>
    readonly region?: string | null
    readonly maxAttempts?: number
}

export type BuildSandboxDispatchResult = {
    readonly job: BuildSandboxJobRow
    readonly worker: BuildWorkerRow
}

export type BuildAttestationSubmission = {
    readonly statement: unknown
    readonly statementHash: string
    readonly signerKeyId: string
    readonly signerPublicKey: string
    readonly signature: string
    readonly signedAt: string
}

export type CompleteBuildJobInput = {
    readonly organizationId: string
    readonly jobId: string
    readonly leaseOwner: string
    readonly attestation: BuildAttestationSubmission
    readonly imageDigest?: string
    readonly sourceDigest?: string
    readonly expectedSignerKeyId?: string
    readonly result?: Readonly<Record<string, unknown>>
}

export type CompleteBuildJobResult = {
    readonly job: BuildSandboxJobRow
    readonly attestation: BuildAttestationRow
}

export type FailBuildJobInput = {
    readonly organizationId: string
    readonly jobId: string
    readonly leaseOwner: string
    readonly errorCode: string
    readonly errorMessage: string
}

export type CancelBuildJobInput = {
    readonly organizationId: string
    readonly jobId: string
    readonly reason: string
}

export type BuildSandboxPoolShape = {
    readonly registerBuilder: (
        input: RegisterBuilderInput
    ) => Effect.Effect<
        BuildWorkerRow,
        | BuildWorkerIsolationViolation
        | BuildWorkerCapabilityMissing
        | BuildWorkerUnavailable
        | BuildSandboxStoreUnavailable,
        | BuildSandboxRepository
        | RuntimeDb
        | RuntimeDatabasePort
        | BuildSandboxClockPort
        | BuildAttestationSignerPort
    >
    readonly heartbeat: (
        workerId: string,
        input: HeartbeatWorkerInput
    ) => Effect.Effect<
        BuildWorkerRow,
        | BuildWorkerIsolationViolation
        | BuildWorkerCapabilityMissing
        | BuildWorkerUnavailable
        | BuildSandboxStoreUnavailable,
        | BuildSandboxRepository
        | RuntimeDb
        | RuntimeDatabasePort
        | BuildSandboxClockPort
        | BuildAttestationSignerPort
    >
    readonly enqueueJob: (
        input: EnqueueBuildJobInput
    ) => Effect.Effect<
        BuildSandboxJobRow,
        | BuildEgressPolicyInvalid
        | BuildWorkerIsolationViolation
        | BuildSandboxStoreUnavailable,
        | BuildSandboxRepository
        | RuntimeDb
        | RuntimeDatabasePort
        | BuildSandboxClockPort
        | BuildAttestationSignerPort
    >
    readonly dispatchNext: (
        leaseOwner: string,
        now: Date,
        leaseMs: number,
        options: BuildSandboxDispatchOptions
    ) => Effect.Effect<
        BuildSandboxDispatchResult | null,
        | BuildWorkerCapabilityMissing
        | BuildWorkerUnavailable
        | BuildSandboxDispatchRefused
        | BuildWorkerIsolationViolation
        | BuildSandboxStoreUnavailable,
        | BuildSandboxRepository
        | RuntimeDb
        | RuntimeDatabasePort
        | BuildSandboxClockPort
        | BuildAttestationSignerPort
    >
    readonly completeJob: (
        input: CompleteBuildJobInput
    ) => Effect.Effect<
        CompleteBuildJobResult,
        | BuildJobLeaseLost
        | BuildAttestationInvalid
        | BuildWorkerUnavailable
        | BuildSandboxDispatchRefused
        | BuildWorkerIsolationViolation
        | BuildSandboxStoreUnavailable,
        | BuildSandboxRepository
        | RuntimeDb
        | RuntimeDatabasePort
        | BuildSandboxClockPort
        | BuildAttestationSignerPort
    >
    readonly failJob: (
        input: FailBuildJobInput
    ) => Effect.Effect<
        BuildSandboxJobRow,
        | BuildJobLeaseLost
        | BuildSandboxDispatchRefused
        | BuildSandboxStoreUnavailable,
        | BuildSandboxRepository
        | RuntimeDb
        | RuntimeDatabasePort
        | BuildSandboxClockPort
        | BuildAttestationSignerPort
    >
    readonly cancelJob: (
        input: CancelBuildJobInput
    ) => Effect.Effect<
        BuildSandboxJobRow,
        BuildSandboxDispatchRefused | BuildSandboxStoreUnavailable,
        | BuildSandboxRepository
        | RuntimeDb
        | RuntimeDatabasePort
        | BuildSandboxClockPort
        | BuildAttestationSignerPort
    >
}

function isolationError(
    field: string,
    reason: string
): BuildWorkerIsolationViolation {
    return new BuildWorkerIsolationViolation({
        field,
        reason,
        dependency: BUILD_SANDBOX_DEPENDENCY,
        manualPath: BUILD_SANDBOX_MANUAL_PATH,
    })
}

function boundedText(value: unknown, field: string, max: number): string {
    if (typeof value !== 'string') {
        throw isolationError(field, `${field} must be a string`)
    }
    const trimmed = value.trim()
    if (trimmed.length === 0 || trimmed.length > max) {
        throw isolationError(
            field,
            `${field} must be 1-${String(max)} characters`
        )
    }
    return trimmed
}

function requireOrganizationId(value: unknown): string {
    return boundedText(value, 'organizationId', 128)
}

function normalizeLabels(
    labels: Readonly<Record<string, string>> | undefined
): Record<string, string> {
    if (labels === undefined) return {}
    const raw: unknown = labels
    if (
        raw === null ||
        typeof raw !== 'object' ||
        Array.isArray(raw)
    ) {
        throw isolationError('labels', 'Builder labels must be an object')
    }
    const entries = Object.entries(labels)
    if (entries.length > 64) {
        throw isolationError(
            'labels',
            'Builder labels may contain at most 64 entries'
        )
    }
    const normalized: Record<string, string> = {}
    for (const [key, raw] of entries) {
        if (!LABEL_KEY_PATTERN.test(key)) {
            throw isolationError(
                'labels',
                `Builder label key "${key.slice(0, 80)}" is invalid`
            )
        }
        if (
            typeof raw !== 'string' ||
            raw.length > 512 ||
            hasForbiddenLabelValue(raw)
        ) {
            throw isolationError(
                'labels',
                `Builder label "${key.slice(0, 80)}" has an invalid value`
            )
        }
        normalized[key] = raw
    }
    return normalized
}

function normalizeEndpoint(value: unknown): string | null {
    if (value === undefined || value === null) return null
    if (typeof value !== 'string') {
        throw isolationError('endpoint', 'Builder endpoint must be a string')
    }
    const trimmed = value.trim()
    if (trimmed.length === 0) return null
    if (trimmed.length > 512 || hasForbiddenLabelValue(trimmed)) {
        throw isolationError(
            'endpoint',
            'Builder endpoint must be a single line of at most 512 characters'
        )
    }
    return trimmed
}

function normalizeOptionalText(
    value: unknown,
    field: string,
    max: number
): string | null {
    if (value === undefined || value === null) return null
    if (typeof value !== 'string') {
        throw isolationError(field, `${field} must be a string`)
    }
    const trimmed = value.trim()
    if (trimmed.length === 0) return null
    if (trimmed.length > max || hasForbiddenLabelValue(trimmed)) {
        throw isolationError(
            field,
            `${field} must be at most ${String(max)} characters`
        )
    }
    return trimmed
}

function parseBoundedRecord(
    value: unknown,
    field: string,
    maxBytes: number
): Record<string, unknown> {
    if (value === null || typeof value !== 'object' || Array.isArray(value)) {
        throw isolationError(field, `${field} must be a JSON object`)
    }
    const json = canonicalJson(value)
    if (Buffer.byteLength(json, 'utf8') > maxBytes) {
        throw isolationError(
            field,
            `${field} exceeds the ${String(maxBytes)} byte bound`
        )
    }
    const parsed: unknown = JSON.parse(json)
    if (
        parsed === null ||
        typeof parsed !== 'object' ||
        Array.isArray(parsed)
    ) {
        throw isolationError(field, `${field} must be a JSON object`)
    }
    return value as Record<string, unknown>
}

function dispatchRefused(
    code: string,
    reason: string,
    jobId: string | null,
    workerId: string | null
): BuildSandboxDispatchRefused {
    return new BuildSandboxDispatchRefused({
        code,
        reason,
        dependency: BUILD_SANDBOX_DEPENDENCY,
        manualPath: BUILD_SANDBOX_MANUAL_PATH,
        jobId,
        workerId,
    })
}

function leaseLost(
    jobId: string,
    leaseOwner: string,
    reason: string
): BuildJobLeaseLost {
    return new BuildJobLeaseLost({ jobId, leaseOwner, reason })
}

function storeUnavailable(
    operation: string,
    reason: string
): BuildSandboxStoreUnavailable {
    return new BuildSandboxStoreUnavailable({
        operation,
        reason,
        dependency: BUILD_SANDBOX_STORE_DEPENDENCY,
        manualPath: BUILD_SANDBOX_STORE_MANUAL_PATH,
    })
}

function assertWorkerCapabilities(
    input: readonly unknown[],
    workerId: string | null
): readonly string[] {
    const capabilities = normalizeBuilderCapabilities(input)
    if (!capabilities.includes('buildkit-rootless')) {
        throw new BuildWorkerCapabilityMissing({
            reason: 'A builder worker must advertise the buildkit-rootless capability',
            dependency: BUILD_SANDBOX_DEPENDENCY,
            manualPath: BUILD_SANDBOX_MANUAL_PATH,
            requiredCapabilities: ['buildkit-rootless'],
            missingCapabilities: ['buildkit-rootless'],
            workerId,
        })
    }
    return capabilities
}

/**
 * The isolated build sandbox pool: rootless builder registration, job enqueue,
 * capability/capacity selection, fenced lease dispatch and signed attestation
 * completion. Tenant scope is carried explicitly in every input.
 */
export class BuildSandboxPool extends Context.Service<
    BuildSandboxPool,
    BuildSandboxPoolShape
>()('runtime/BuildSandboxPool') {
    static readonly live = class BuildSandboxPoolImpl implements BuildSandboxPoolShape {
        registerBuilder(
            input: RegisterBuilderInput
        ): ReturnType<BuildSandboxPoolShape['registerBuilder']> {
            return Effect.gen({ self: this }, function* () {
                try {
                    const organizationId = requireOrganizationId(
                        input.organizationId
                    )
                    if (input.memberKind !== BUILDER_MEMBER_KIND) {
                        throw isolationError(
                            'memberKind',
                            `Build workers must use member kind "${BUILDER_MEMBER_KIND}"`
                        )
                    }
                    const nodeId = boundedText(input.nodeId, 'nodeId', 128)
                    if (!NODE_ID_PATTERN.test(nodeId)) {
                        throw isolationError(
                            'nodeId',
                            'Builder nodeId contains unsupported characters'
                        )
                    }
                    assertBuilderIsolation(input)
                    const capabilities = assertWorkerCapabilities(
                        input.capabilities,
                        null
                    )
                    const status: unknown = input.status ?? 'offline'
                    if (status !== 'online' && status !== 'offline') {
                        throw isolationError(
                            'status',
                            'A builder registration may be online or offline'
                        )
                    }
                    const maxJobs = input.maxJobs ?? 1
                    if (
                        !Number.isInteger(maxJobs) ||
                        maxJobs < 1 ||
                        maxJobs > 64
                    ) {
                        throw isolationError(
                            'maxJobs',
                            'Builder maxJobs must be an integer between 1 and 64'
                        )
                    }
                    const requestedActive = input.activeJobs ?? 0
                    if (
                        !Number.isInteger(requestedActive) ||
                        requestedActive < 0 ||
                        requestedActive > maxJobs
                    ) {
                        throw isolationError(
                            'activeJobs',
                            'Builder activeJobs must be between 0 and maxJobs'
                        )
                    }
                    const displayName = normalizeOptionalText(
                        input.displayName,
                        'displayName',
                        120
                    )
                    const buildkitVersion = normalizeOptionalText(
                        input.buildkitVersion,
                        'buildkitVersion',
                        128
                    )
                    const endpoint = normalizeEndpoint(input.endpoint)
                    const labels = normalizeLabels(input.labels)
                    const repository = yield* BuildSandboxRepository
                    const clock = yield* BuildSandboxClockPort
                    const now = yield* clock.now()
                    const existing = yield* repository.findWorkerByNode(
                        organizationId,
                        nodeId
                    )
                    if (existing !== null && existing.status === 'revoked') {
                        return yield* Effect.fail(
                            new BuildWorkerUnavailable({
                                code: 'worker_revoked',
                                reason: `Builder worker "${existing.id}" is revoked and cannot re-register`,
                                dependency: BUILD_SANDBOX_DEPENDENCY,
                                manualPath: BUILD_SANDBOX_MANUAL_PATH,
                                workerId: existing.id,
                            })
                        )
                    }
                    const worker = yield* repository.upsertWorker({
                        organizationId,
                        nodeId,
                        memberKind: BUILDER_MEMBER_KIND,
                        displayName,
                        capabilities: [...capabilities],
                        status,
                        rootless: true,
                        buildkitVersion,
                        endpoint,
                        labels,
                        maxJobs,
                        activeJobs: existing?.activeJobs ?? requestedActive,
                        lastHeartbeatAt: status === 'online' ? now : null,
                        createdAt: existing?.createdAt ?? now,
                        updatedAt: now,
                    })
                    return worker
                } catch (error) {
                    return yield* Effect.fail(error as never)
                }
            })
        }

        heartbeat(
            workerId: string,
            input: HeartbeatWorkerInput
        ): ReturnType<BuildSandboxPoolShape['heartbeat']> {
            return Effect.gen({ self: this }, function* () {
                try {
                    const organizationId = requireOrganizationId(
                        input.organizationId
                    )
                    const id = boundedText(workerId, 'workerId', 64)
                    assertBuilderIsolation(input)
                    const repository = yield* BuildSandboxRepository
                    const clock = yield* BuildSandboxClockPort
                    const now = yield* clock.now()
                    const existing = yield* repository.findWorkerById(
                        organizationId,
                        id
                    )
                    if (existing === null) {
                        return yield* Effect.fail(
                            new BuildWorkerUnavailable({
                                code: 'worker_not_found',
                                reason: `Builder worker "${id}" is not registered in organization "${organizationId}"`,
                                dependency: BUILD_SANDBOX_DEPENDENCY,
                                manualPath: BUILD_SANDBOX_MANUAL_PATH,
                                workerId: id,
                            })
                        )
                    }
                    if (existing.status === 'revoked') {
                        return yield* Effect.fail(
                            new BuildWorkerUnavailable({
                                code: 'worker_revoked',
                                reason: `Builder worker "${id}" is revoked`,
                                dependency: BUILD_SANDBOX_DEPENDENCY,
                                manualPath: BUILD_SANDBOX_MANUAL_PATH,
                                workerId: id,
                            })
                        )
                    }
                    const capabilities = assertWorkerCapabilities(
                        input.capabilities ?? existing.capabilities,
                        id
                    )
                    const status: unknown = input.status ?? 'online'
                    if (
                        status !== 'online' &&
                        status !== 'draining' &&
                        status !== 'offline'
                    ) {
                        throw isolationError(
                            'status',
                            'A builder heartbeat status must be online, draining or offline'
                        )
                    }
                    const activeJobs = input.activeJobs ?? existing.activeJobs
                    if (
                        !Number.isInteger(activeJobs) ||
                        activeJobs < 0 ||
                        activeJobs > existing.maxJobs
                    ) {
                        return yield* Effect.fail(
                            new BuildWorkerUnavailable({
                                code: 'active_jobs_invalid',
                                reason: `Builder worker "${id}" reported activeJobs outside 0..${String(existing.maxJobs)}`,
                                dependency: BUILD_SANDBOX_DEPENDENCY,
                                manualPath: BUILD_SANDBOX_MANUAL_PATH,
                                workerId: id,
                            })
                        )
                    }
                    const updated = yield* repository.updateWorkerHeartbeat({
                        organizationId,
                        workerId: id,
                        capabilities: [...capabilities],
                        status,
                        activeJobs,
                        buildkitVersion:
                            input.buildkitVersion === undefined
                                ? existing.buildkitVersion
                                : normalizeOptionalText(
                                      input.buildkitVersion,
                                      'buildkitVersion',
                                      128
                                  ),
                        endpoint:
                            input.endpoint === undefined
                                ? existing.endpoint
                                : normalizeEndpoint(input.endpoint),
                        labels:
                            input.labels === undefined
                                ? existing.labels
                                : normalizeLabels(input.labels),
                        now,
                    })
                    if (updated === null) {
                        return yield* Effect.fail(
                            new BuildWorkerUnavailable({
                                code: 'worker_revoked',
                                reason: `Builder worker "${id}" is revoked and cannot heartbeat`,
                                dependency: BUILD_SANDBOX_DEPENDENCY,
                                manualPath: BUILD_SANDBOX_MANUAL_PATH,
                                workerId: id,
                            })
                        )
                    }
                    return updated
                } catch (error) {
                    return yield* Effect.fail(error as never)
                }
            })
        }

        enqueueJob(
            input: EnqueueBuildJobInput
        ): ReturnType<BuildSandboxPoolShape['enqueueJob']> {
            return Effect.gen({ self: this }, function* () {
                try {
                    const organizationId = requireOrganizationId(
                        input.organizationId
                    )
                    const buildAttemptId = boundedText(
                        input.buildAttemptId,
                        'buildAttemptId',
                        256
                    )
                    const priority = input.priority ?? 0
                    if (
                        !Number.isInteger(priority) ||
                        priority < -1000 ||
                        priority > 1000
                    ) {
                        throw isolationError(
                            'priority',
                            'Build job priority must be an integer between -1000 and 1000'
                        )
                    }
                    const payload = parseBoundedRecord(
                        input.payload,
                        'payload',
                        MAX_PAYLOAD_BYTES
                    )
                    assertBuilderIsolation({ payload })
                    const normalizedEgress = validateBuildEgressPolicy(
                        input.egressPolicy
                    )
                    const repository = yield* BuildSandboxRepository
                    const existing = yield* repository.findJobByAttempt(
                        organizationId,
                        buildAttemptId
                    )
                    if (existing !== null) return existing
                    const clock = yield* BuildSandboxClockPort
                    const now = yield* clock.now()
                    const egressPolicy = JSON.parse(
                        canonicalJson(normalizedEgress)
                    ) as Record<string, unknown>
                    const values: BuildSandboxJobInsert = {
                        organizationId,
                        buildAttemptId,
                        serviceId: normalizeOptionalText(
                            input.serviceId,
                            'serviceId',
                            256
                        ),
                        deploymentId: normalizeOptionalText(
                            input.deploymentId,
                            'deploymentId',
                            256
                        ),
                        status: 'queued',
                        priority,
                        payload,
                        egressPolicy,
                        attempts: 0,
                        createdAt: now,
                        updatedAt: now,
                    }
                    return yield* repository.insertJob(values)
                } catch (error) {
                    return yield* Effect.fail(error as never)
                }
            })
        }

        dispatchNext(
            leaseOwner: string,
            now: Date,
            leaseMs: number,
            options: BuildSandboxDispatchOptions
        ): ReturnType<BuildSandboxPoolShape['dispatchNext']> {
            return Effect.gen({ self: this }, function* () {
                try {
                    const organizationId = requireOrganizationId(
                        options.organizationId
                    )
                    const owner = boundedText(leaseOwner, 'leaseOwner', 256)
                    if (!(now instanceof Date) || Number.isNaN(now.getTime())) {
                        throw dispatchRefused(
                            'clock_invalid',
                            'Build dispatch clock is invalid',
                            null,
                            null
                        )
                    }
                    const requiredCapabilities = normalizeBuilderCapabilities([
                        ...(options.requiredCapabilities ??
                            DEFAULT_REQUIRED_CAPABILITIES),
                    ])
                    const labels = normalizeLabels(options.labels)
                    const repository = yield* BuildSandboxRepository
                    const job =
                        yield* repository.findNextQueuedJob(organizationId)
                    if (job === null) return null
                    const workers =
                        yield* repository.listWorkers(organizationId)
                    const worker = selectBuilderWorker(workers, {
                        organizationId,
                        requiredCapabilities,
                        labels,
                        region: options.region ?? null,
                        now,
                    })
                    const plan = planBuildJobDispatch(job, worker, {
                        now,
                        leaseMs,
                        leaseOwner: owner,
                        maxAttempts:
                            options.maxAttempts ?? MAX_BUILD_JOB_ATTEMPTS,
                    })
                    const claimedWorker = yield* repository.claimWorkerSlot({
                        organizationId,
                        workerId: worker.id,
                        now,
                    })
                    if (claimedWorker === null) {
                        return yield* Effect.fail(
                            new BuildWorkerUnavailable({
                                code: 'capacity_exhausted',
                                reason: `Builder worker "${worker.id}" has no spare capacity`,
                                dependency: BUILD_SANDBOX_DEPENDENCY,
                                manualPath: BUILD_SANDBOX_MANUAL_PATH,
                                workerId: worker.id,
                            })
                        )
                    }
                    const claimExit = yield* Effect.exit(
                        repository.claimNextQueuedJob({
                            organizationId,
                            workerId: worker.id,
                            jobId: job.id,
                            leaseOwner: owner,
                            leaseExpiresAt: new Date(plan.leaseExpiresAt),
                            attempt: plan.attempt,
                            now,
                        })
                    )
                    if (Exit.isFailure(claimExit)) {
                        yield* repository.releaseWorkerSlot({
                            organizationId,
                            workerId: worker.id,
                            now,
                        })
                        return yield* Effect.failCause(claimExit.cause)
                    }
                    if (claimExit.value === null) {
                        yield* repository.releaseWorkerSlot({
                            organizationId,
                            workerId: worker.id,
                            now,
                        })
                        return null
                    }
                    return { job: claimExit.value, worker: claimedWorker }
                } catch (error) {
                    return yield* Effect.fail(error as never)
                }
            })
        }

        completeJob(
            input: CompleteBuildJobInput
        ): ReturnType<BuildSandboxPoolShape['completeJob']> {
            return Effect.gen({ self: this }, function* () {
                try {
                    const organizationId = requireOrganizationId(
                        input.organizationId
                    )
                    const jobId = boundedText(input.jobId, 'jobId', 64)
                    const leaseOwner = boundedText(
                        input.leaseOwner,
                        'leaseOwner',
                        256
                    )
                    const repository = yield* BuildSandboxRepository
                    const clock = yield* BuildSandboxClockPort
                    const signer = yield* BuildAttestationSignerPort
                    const now = yield* clock.now()
                    const job = yield* repository.findJobById(
                        organizationId,
                        jobId
                    )
                    if (job === null) {
                        return yield* Effect.fail(
                            leaseLost(
                                jobId,
                                leaseOwner,
                                `Build job "${jobId}" does not exist in organization "${organizationId}"`
                            )
                        )
                    }
                    assertJobLeaseHeld(job, leaseOwner, now)
                    if (job.workerId === null) {
                        return yield* Effect.fail(
                            dispatchRefused(
                                'worker_missing',
                                `Build job "${jobId}" has no assigned builder worker`,
                                jobId,
                                null
                            )
                        )
                    }
                    const worker = yield* repository.findWorkerById(
                        organizationId,
                        job.workerId
                    )
                    if (worker === null) {
                        return yield* Effect.fail(
                            new BuildWorkerUnavailable({
                                code: 'worker_not_found',
                                reason: `Builder worker "${job.workerId}" for job "${jobId}" is not registered`,
                                dependency: BUILD_SANDBOX_DEPENDENCY,
                                manualPath: BUILD_SANDBOX_MANUAL_PATH,
                                workerId: job.workerId,
                            })
                        )
                    }
                    const payloadRecord = job.payload
                    const imageDigestCandidate =
                        input.imageDigest ??
                        (typeof payloadRecord.imageDigest === 'string'
                            ? payloadRecord.imageDigest
                            : typeof payloadRecord.image === 'string'
                              ? payloadRecord.image
                              : undefined)
                    if (
                        typeof imageDigestCandidate !== 'string' ||
                        !/^(?:[^\s@]+@)?sha256:[0-9a-f]{64}$/.test(
                            imageDigestCandidate.trim()
                        )
                    ) {
                        return yield* Effect.fail(
                            new BuildAttestationInvalid({
                                code: 'attestation_image_unbound',
                                reason: `Build job "${jobId}" has no digest-pinned image to bind the attestation to`,
                            })
                        )
                    }
                    const imageDigest = imageDigestCandidate.trim()
                    const sourceDigest =
                        input.sourceDigest ??
                        (typeof payloadRecord.sourceDigest === 'string'
                            ? payloadRecord.sourceDigest
                            : undefined)
                    const expected: BuildAttestationExpected = {
                        buildAttemptId: job.buildAttemptId,
                        jobId: job.id,
                        workerNodeId: worker.nodeId,
                        imageDigest,
                        egressPolicyHash: buildEgressPolicyHash(
                            job.egressPolicy
                        ),
                        ...(sourceDigest === undefined ? {} : { sourceDigest }),
                        ...(input.expectedSignerKeyId === undefined
                            ? {}
                            : { signerKeyId: input.expectedSignerKeyId }),
                    }
                    const statement: BuildAttestationStatement = yield* signer
                        .verify(input.attestation, expected)
                        .pipe(
                            Effect.mapError((cause) =>
                                cause instanceof BuildAttestationInvalid
                                    ? cause
                                    : new BuildAttestationInvalid({
                                          code: 'attestation_verify_failed',
                                          reason: 'Build attestation verification failed',
                                      })
                            )
                        )
                    const signedAt = new Date(input.attestation.signedAt)
                    if (Number.isNaN(signedAt.getTime())) {
                        return yield* Effect.fail(
                            new BuildAttestationInvalid({
                                code: 'attestation_signed_at_invalid',
                                reason: 'Build attestation signedAt is not a valid timestamp',
                            })
                        )
                    }
                    const result = parseBoundedRecord(
                        input.result ?? {},
                        'result',
                        MAX_RESULT_BYTES
                    )
                    const statementRecord = JSON.parse(
                        canonicalJson(statement)
                    ) as Record<string, unknown>
                    const statementHash =
                        buildAttestationStatementHash(statement)
                    if (statementHash !== input.attestation.statementHash) {
                        return yield* Effect.fail(
                            new BuildAttestationInvalid({
                                code: 'attestation_hash_mismatch',
                                reason: 'Build attestation hash does not match the verified statement',
                            })
                        )
                    }
                    const attestation: BuildAttestationInsert = {
                        organizationId,
                        jobId: job.id,
                        buildAttemptId: job.buildAttemptId,
                        statement: statementRecord,
                        statementHash,
                        signerKeyId: input.attestation.signerKeyId,
                        signerPublicKey: input.attestation.signerPublicKey,
                        signature: input.attestation.signature,
                        verified: true,
                        signedAt,
                        createdAt: now,
                    }
                    const completed = yield* repository.completeJob({
                        organizationId,
                        jobId: job.id,
                        leaseOwner,
                        now,
                        result,
                        attestation,
                    })
                    if (completed === null) {
                        return yield* Effect.fail(
                            leaseLost(
                                job.id,
                                leaseOwner,
                                `Build job "${job.id}" lease was lost or already completed`
                            )
                        )
                    }
                    yield* repository.releaseWorkerSlot({
                        organizationId,
                        workerId: worker.id,
                        now,
                    })
                    const persisted = yield* repository.getAttestationByJob(
                        organizationId,
                        job.id
                    )
                    if (persisted === null) {
                        return yield* Effect.fail(
                            storeUnavailable(
                                'getAttestationByJob',
                                `Verified attestation for job "${job.id}" could not be read back`
                            )
                        )
                    }
                    return { job: completed, attestation: persisted }
                } catch (error) {
                    return yield* Effect.fail(error as never)
                }
            })
        }

        failJob(
            input: FailBuildJobInput
        ): ReturnType<BuildSandboxPoolShape['failJob']> {
            return Effect.gen({ self: this }, function* () {
                try {
                    const organizationId = requireOrganizationId(
                        input.organizationId
                    )
                    const jobId = boundedText(input.jobId, 'jobId', 64)
                    const leaseOwner = boundedText(
                        input.leaseOwner,
                        'leaseOwner',
                        256
                    )
                    const errorCode = boundedText(
                        input.errorCode,
                        'errorCode',
                        128
                    )
                    if (
                        typeof input.errorMessage !== 'string' ||
                        input.errorMessage.length > 1_000 ||
                        hasForbiddenLabelValue(input.errorMessage)
                    ) {
                        throw dispatchRefused(
                            'error_message_invalid',
                            'Build job errorMessage must be at most 1000 single-line characters',
                            jobId,
                            null
                        )
                    }
                    const repository = yield* BuildSandboxRepository
                    const clock = yield* BuildSandboxClockPort
                    const now = yield* clock.now()
                    const job = yield* repository.findJobById(
                        organizationId,
                        jobId
                    )
                    if (job === null) {
                        return yield* Effect.fail(
                            leaseLost(
                                jobId,
                                leaseOwner,
                                `Build job "${jobId}" does not exist in organization "${organizationId}"`
                            )
                        )
                    }
                    assertJobLeaseHeld(job, leaseOwner, now)
                    const failed = yield* repository.failJob({
                        organizationId,
                        jobId,
                        leaseOwner,
                        now,
                        errorCode,
                        errorMessage: input.errorMessage,
                    })
                    if (failed === null) {
                        return yield* Effect.fail(
                            leaseLost(
                                job.id,
                                leaseOwner,
                                `Build job "${job.id}" lease was lost`
                            )
                        )
                    }
                    if (job.workerId !== null) {
                        yield* repository.releaseWorkerSlot({
                            organizationId,
                            workerId: job.workerId,
                            now,
                        })
                    }
                    return failed
                } catch (error) {
                    return yield* Effect.fail(error as never)
                }
            })
        }

        cancelJob(
            input: CancelBuildJobInput
        ): ReturnType<BuildSandboxPoolShape['cancelJob']> {
            return Effect.gen({ self: this }, function* () {
                try {
                    const organizationId = requireOrganizationId(
                        input.organizationId
                    )
                    const jobId = boundedText(input.jobId, 'jobId', 64)
                    if (
                        typeof input.reason !== 'string' ||
                        input.reason.length > 500 ||
                        hasForbiddenLabelValue(input.reason)
                    ) {
                        throw dispatchRefused(
                            'reason_invalid',
                            'Build job cancellation reason must be at most 500 single-line characters',
                            jobId,
                            null
                        )
                    }
                    const repository = yield* BuildSandboxRepository
                    const clock = yield* BuildSandboxClockPort
                    const now = yield* clock.now()
                    const job = yield* repository.findJobById(
                        organizationId,
                        jobId
                    )
                    if (job === null) {
                        return yield* Effect.fail(
                            dispatchRefused(
                                'job_not_found',
                                `Build job "${jobId}" does not exist in organization "${organizationId}"`,
                                jobId,
                                null
                            )
                        )
                    }
                    if (isTerminalBuildJobStatus(job.status)) {
                        return yield* Effect.fail(
                            dispatchRefused(
                                'job_terminal',
                                `Build job "${jobId}" is already terminal (${job.status})`,
                                job.id,
                                job.workerId
                            )
                        )
                    }
                    const cancelled = yield* repository.cancelJob({
                        organizationId,
                        jobId,
                        now,
                        reason: input.reason,
                    })
                    if (cancelled === null) {
                        return yield* Effect.fail(
                            dispatchRefused(
                                'job_not_cancellable',
                                `Build job "${jobId}" could not be cancelled in its current state`,
                                job.id,
                                job.workerId
                            )
                        )
                    }
                    if (job.workerId !== null) {
                        yield* repository.releaseWorkerSlot({
                            organizationId,
                            workerId: job.workerId,
                            now,
                        })
                    }
                    return cancelled
                } catch (error) {
                    return yield* Effect.fail(error as never)
                }
            })
        }
    }
}
