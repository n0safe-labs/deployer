import { createHash } from 'node:crypto'

import type { WorkloadAssertionClaims } from '@deployer/runtime-app-contracts'

import {
    buildWorkloadHardening,
    nomadHardeningFields,
} from '../runners/base/workload-hardening'
import { executorRefused } from '../schedule-executors/schedule-executor.errors'

import type {
    RuntimeScheduleExternalStatus,
    RuntimeScheduleRecord,
} from './runtime-app.g04.rules'

const DNS_LABEL = /^[a-z0-9]([-a-z0-9]*[a-z0-9])?$/
const NOMAD_NAME = /^[A-Za-z0-9][A-Za-z0-9_-]*$/
const DIGEST = /^sha256:[0-9a-f]{64}$/

function asRecord(value: unknown): Record<string, unknown> | null {
    return typeof value === 'object' && value !== null && !Array.isArray(value)
        ? (value as Record<string, unknown>)
        : null
}

export function sanitizeScheduleLabelValue(value: string): string {
    const normalized = value
        .replace(/[^A-Za-z0-9._-]+/g, '-')
        .replace(/^[^A-Za-z0-9]+/, '')
        .replace(/[^A-Za-z0-9]+$/, '')
        .slice(0, 63)
    return normalized === '' ? 'unknown' : normalized
}

export function scheduleSlotHash(input: {
    readonly scheduleId: string
    readonly scheduledFor: Date | null
    readonly runId: string
}): string {
    const seed =
        input.scheduledFor === null
            ? `${input.scheduleId}|manual|${input.runId}`
            : `${input.scheduleId}|${input.scheduledFor.toISOString()}`
    return createHash('sha256').update(seed).digest('hex').slice(0, 8)
}

function scheduleShortId(scheduleId: string): string {
    const cleaned = scheduleId.replace(/[^A-Za-z0-9]/g, '').toLowerCase()
    return (cleaned === '' ? 'schedule' : cleaned).slice(0, 8)
}

/**
 * Deterministic DNS-1123 label for a one-shot Kubernetes schedule Job:
 * `rapp-<schedule8>-<slotHash8>` (<= 63 chars). Same due slot → same name so
 * a replay reuses the existing Job instead of creating a duplicate.
 */
export function kubernetesScheduleJobName(input: {
    readonly scheduleId: string
    readonly scheduledFor: Date | null
    readonly runId: string
}): string {
    return `rapp-${scheduleShortId(input.scheduleId)}-${scheduleSlotHash(input)}`
}

/** Deterministic Nomad job name for a one-shot batch occurrence. */
export function nomadScheduleJobName(input: {
    readonly scheduleId: string
    readonly scheduledFor: Date | null
    readonly runId: string
}): string {
    return `rapp-${scheduleShortId(input.scheduleId)}-${scheduleSlotHash(input)}`
}

export function scheduleOwnershipLabels(input: {
    readonly schedule: RuntimeScheduleRecord
    readonly claims: WorkloadAssertionClaims
    readonly runId: string
}): Record<string, string> {
    const { schedule, claims, runId } = input
    return {
        'deployer.managed': 'true',
        'deployer.managed_by': 'runtime_app_schedule',
        'deployer.organization_id': sanitizeScheduleLabelValue(
            schedule.organizationId
        ),
        'deployer.project_id': sanitizeScheduleLabelValue(
            schedule.projectId ?? claims.projectId
        ),
        'deployer.service_id': sanitizeScheduleLabelValue(schedule.serviceId),
        'deployer.deployment_id': sanitizeScheduleLabelValue(
            schedule.deploymentId
        ),
        'deployer.environment': sanitizeScheduleLabelValue(
            schedule.environment
        ),
        'deployer.workload_id': sanitizeScheduleLabelValue(schedule.workloadId),
        'deployer.schedule_id': sanitizeScheduleLabelValue(schedule.id),
        'deployer.schedule_run_id': sanitizeScheduleLabelValue(runId),
    }
}

export function pinScheduleImage(image: string, imageDigest: string): string {
    const digest = imageDigest.trim()
    if (!DIGEST.test(digest)) {
        throw executorRefused(
            'invalid_config',
            'Schedule image digest must be sha256:<64 hex>'
        )
    }
    const base = image.trim().replace(/@sha256:[0-9a-f]{64}$/, '')
    if (base === '' || /\s/.test(base)) {
        throw executorRefused(
            'invalid_config',
            'Schedule image reference is invalid'
        )
    }
    return `${base}@${digest}`
}

function assertCommand(command: readonly string[]): {
    readonly command: string
    readonly args: readonly string[]
} {
    const [argv0 = '', ...args] = command
    const executable = argv0.trim()
    if (command.length === 0 || executable === '') {
        throw executorRefused(
            'invalid_config',
            'Schedule command must include an executable'
        )
    }
    return { command: argv0, args }
}

export function assertKubernetesScheduleNamespace(namespace: string): void {
    if (
        namespace.length === 0 ||
        namespace.length > 63 ||
        !DNS_LABEL.test(namespace)
    ) {
        throw executorRefused(
            'namespace_invalid',
            `Kubernetes namespace must be a DNS-1123 label (got '${namespace}')`
        )
    }
}

export function assertNomadScheduleName(
    value: string,
    field: 'namespace' | 'datacenter' | 'name'
): void {
    if (value.length === 0 || value.length > 128 || !NOMAD_NAME.test(value)) {
        throw executorRefused(
            field === 'namespace' ? 'namespace_invalid' : 'name_invalid',
            `Nomad ${field} '${value}' must use letters, digits, '_' or '-' and start with a letter or digit`
        )
    }
}

export type BuildKubernetesScheduleJobInput = {
    readonly schedule: RuntimeScheduleRecord
    readonly runId: string
    readonly scheduledFor: Date | null
    readonly claims: WorkloadAssertionClaims
    readonly image: string
    readonly imageDigest: string
    readonly command: readonly string[]
    readonly timeoutMs: number
    readonly ttlSeconds: number
    readonly namespace: string
    readonly name?: string
}

/** Pure batch/v1 one-shot Job manifest for a due runtime-app schedule occurrence. */
export function buildKubernetesScheduleJobManifest(
    input: BuildKubernetesScheduleJobInput
): Record<string, unknown> {
    assertKubernetesScheduleNamespace(input.namespace)
    const name =
        input.name ??
        kubernetesScheduleJobName({
            scheduleId: input.schedule.id,
            scheduledFor: input.scheduledFor,
            runId: input.runId,
        })
    if (name.length === 0 || name.length > 63 || !DNS_LABEL.test(name)) {
        throw executorRefused(
            'name_invalid',
            `Kubernetes Job name '${name}' must be a DNS-1123 label of at most 63 characters`
        )
    }
    const labels = scheduleOwnershipLabels({
        schedule: input.schedule,
        claims: input.claims,
        runId: input.runId,
    })
    const { command, args } = assertCommand(input.command)
    const image = pinScheduleImage(input.image, input.imageDigest)
    const timeoutMs = Number.isFinite(input.timeoutMs)
        ? Math.max(1, Math.ceil(input.timeoutMs / 1000))
        : 1
    const ttlSeconds = Number.isFinite(input.ttlSeconds)
        ? Math.max(1, Math.min(86_400, Math.trunc(input.ttlSeconds)))
        : 1
    return {
        apiVersion: 'batch/v1',
        kind: 'Job',
        metadata: {
            name,
            namespace: input.namespace,
            labels,
        },
        spec: {
            backoffLimit: 0,
            activeDeadlineSeconds: timeoutMs,
            ttlSecondsAfterFinished: ttlSeconds,
            template: {
                metadata: { labels },
                spec: {
                    restartPolicy: 'Never',
                    containers: [
                        {
                            name: 'app',
                            image,
                            command: [command],
                            ...(args.length === 0 ? {} : { args: [...args] }),
                            env: [],
                            securityContext: {
                                runAsUser: 1000,
                                runAsGroup: 1000,
                                runAsNonRoot: true,
                                allowPrivilegeEscalation: false,
                                readOnlyRootFilesystem: true,
                                capabilities: { drop: ['ALL'] },
                                seccompProfile: { type: 'RuntimeDefault' },
                            },
                        },
                    ],
                },
            },
        },
    }
}

export type BuildNomadScheduleJobInput = {
    readonly schedule: RuntimeScheduleRecord
    readonly runId: string
    readonly scheduledFor: Date | null
    readonly claims: WorkloadAssertionClaims
    readonly image: string
    readonly imageDigest: string
    readonly command: readonly string[]
    readonly namespace: string
    readonly datacenter: string
    readonly name?: string
    readonly taskGroups?: readonly Record<string, unknown>[]
    readonly tasks?: readonly Record<string, unknown>[]
    readonly services?: readonly Record<string, unknown>[]
    readonly constraints?: readonly Record<string, unknown>[]
}

/** Pure one-shot Nomad batch job manifest for a due runtime-app schedule occurrence. */
export function buildNomadScheduleJobManifest(
    input: BuildNomadScheduleJobInput
): Record<string, unknown> {
    assertNomadScheduleName(input.namespace, 'namespace')
    assertNomadScheduleName(input.datacenter, 'datacenter')
    const name =
        input.name ??
        nomadScheduleJobName({
            scheduleId: input.schedule.id,
            scheduledFor: input.scheduledFor,
            runId: input.runId,
        })
    assertNomadScheduleName(name, 'name')
    const labels = scheduleOwnershipLabels({
        schedule: input.schedule,
        claims: input.claims,
        runId: input.runId,
    })
    const { command, args } = assertCommand(input.command)
    const image = pinScheduleImage(input.image, input.imageDigest)
    const hardening = nomadHardeningFields(
        buildWorkloadHardening({ uid: 1000, gid: 1000, tmpfs: false })
    )
    const baseTask = {
        Name: 'app',
        Driver: 'docker',
        Config: {
            ...hardening.dockerConfig,
            ...(hardening.dockerConfig.cap_add === undefined
                ? { cap_add: [] }
                : {}),
            image,
            command,
            ...(args.length === 0 ? {} : { args: [...args] }),
            force_pull: false,
        },
        LogConfig: hardening.logConfig,
    }
    const baseGroup = {
        Name: 'app',
        Count: 1,
        RestartPolicy: {
            Attempts: 0,
            Mode: 'fail',
            Interval: 0,
            Delay: 0,
        },
        Tasks: [baseTask, ...(input.tasks ?? [])],
        ...(input.services !== undefined && input.services.length > 0
            ? { Services: [...input.services] }
            : {}),
        ...(input.constraints !== undefined && input.constraints.length > 0
            ? { Constraints: [...input.constraints] }
            : {}),
    }
    return {
        ID: name,
        Name: name,
        Namespace: input.namespace,
        Datacenters: [input.datacenter],
        Type: 'batch',
        Priority: 50,
        Stop: false,
        Meta: labels,
        TaskGroups: [baseGroup, ...(input.taskGroups ?? [])],
    }
}

/** Honest external status derived from a Kubernetes Job body; metadata-only → provisioned. */
export function parseKubernetesScheduleJobStatus(
    body: Record<string, unknown> | null
): RuntimeScheduleExternalStatus {
    const status = asRecord(body?.status)
    if (status === null) return 'provisioned'
    const failed =
        typeof status.failed === 'number' && status.failed > 0
            ? true
            : Array.isArray(status.conditions) &&
              status.conditions.some((entry) => {
                  const condition = asRecord(entry)
                  return (
                      condition?.type === 'Failed' &&
                      condition.status === 'True'
                  )
              })
    if (failed) return 'failed'
    if (typeof status.active === 'number' && status.active > 0) {
        return 'active'
    }
    return 'provisioned'
}

export function parseNomadScheduleJobStatus(
    job: Record<string, unknown> | null
): RuntimeScheduleExternalStatus {
    if (job === null) return 'unknown'
    if (job.Stop === true) return 'suspended'
    if (job.Status === 'running') return 'active'
    if (job.Status === 'dead') return 'provisioned'
    return 'provisioned'
}

export type RuntimeAppScheduleReconcileOutcome = {
    readonly status: 'enqueued' | 'succeeded' | 'failed'
    readonly externalStatus: RuntimeScheduleExternalStatus
    readonly error: string | null
}

/** Reconcile a dispatched Kubernetes Job body into an honest run state. */
export function reconcileKubernetesScheduleJob(
    body: Record<string, unknown> | null
): RuntimeAppScheduleReconcileOutcome {
    if (body === null) {
        return {
            status: 'failed',
            externalStatus: 'failed',
            error: 'external_job_missing',
        }
    }
    const status = asRecord(body.status)
    if (status === null) {
        return {
            status: 'enqueued',
            externalStatus: 'pending',
            error: null,
        }
    }
    if (typeof status.succeeded === 'number' && status.succeeded >= 1) {
        return {
            status: 'succeeded',
            externalStatus: 'provisioned',
            error: null,
        }
    }
    const failed =
        (typeof status.failed === 'number' && status.failed > 0) ||
        (Array.isArray(status.conditions) &&
            status.conditions.some((entry) => {
                const condition = asRecord(entry)
                return (
                    condition?.type === 'Failed' && condition.status === 'True'
                )
            }))
    if (failed) {
        return {
            status: 'failed',
            externalStatus: 'failed',
            error: 'external_job_failed',
        }
    }
    if (typeof status.active === 'number' && status.active > 0) {
        return {
            status: 'enqueued',
            externalStatus: 'active',
            error: null,
        }
    }
    return {
        status: 'enqueued',
        externalStatus: 'provisioned',
        error: null,
    }
}

function nomadAllocationFailed(allocation: Record<string, unknown>): boolean {
    if (allocation.ClientStatus === 'failed') return true
    const taskStates = asRecord(allocation.TaskStates)
    if (taskStates === null) return false
    for (const value of Object.values(taskStates)) {
        const state = asRecord(value)
        if (state === null) continue
        if (state.Failed === true) return true
        if (typeof state.ExitCode === 'number' && state.ExitCode !== 0) {
            return true
        }
        if (Array.isArray(state.Events)) {
            for (const event of state.Events) {
                const eventRecord = asRecord(event)
                if (eventRecord === null) continue
                if (
                    typeof eventRecord.ExitCode === 'number' &&
                    eventRecord.ExitCode !== 0
                ) {
                    return true
                }
            }
        }
    }
    return false
}

/** Reconcile a dispatched Nomad batch job + allocations into an honest run state. */
export function reconcileNomadScheduleJob(
    job: Record<string, unknown> | null,
    allocations: readonly Record<string, unknown>[] = []
): RuntimeAppScheduleReconcileOutcome {
    if (job === null) {
        return {
            status: 'failed',
            externalStatus: 'failed',
            error: 'external_job_missing',
        }
    }
    if (job.Stop === true) {
        return {
            status: 'failed',
            externalStatus: 'suspended',
            error: 'external_job_stopped',
        }
    }
    if (job.Status === 'running') {
        return {
            status: 'enqueued',
            externalStatus: 'active',
            error: null,
        }
    }
    if (job.Status === 'pending') {
        return {
            status: 'enqueued',
            externalStatus: 'pending',
            error: null,
        }
    }
    if (job.Status === 'failed') {
        return {
            status: 'failed',
            externalStatus: 'failed',
            error: 'external_job_failed',
        }
    }
    if (job.Status === 'dead') {
        if (allocations.some(nomadAllocationFailed)) {
            return {
                status: 'failed',
                externalStatus: 'failed',
                error: 'external_job_failed',
            }
        }
        return {
            status: 'succeeded',
            externalStatus: 'provisioned',
            error: null,
        }
    }
    return {
        status: 'enqueued',
        externalStatus: 'provisioned',
        error: null,
    }
}

export function kubernetesExistingJobOwnedBy(
    body: Record<string, unknown> | null,
    scheduleId: string
): boolean {
    const metadata = asRecord(body?.metadata)
    const labels = asRecord(metadata?.labels)
    if (labels === null) return false
    return (
        labels['deployer.managed_by'] === 'runtime_app_schedule' &&
        labels['deployer.schedule_id'] ===
            sanitizeScheduleLabelValue(scheduleId)
    )
}

export function nomadExistingJobOwnedBy(
    job: Record<string, unknown> | null,
    scheduleId: string
): boolean {
    const meta = asRecord(job?.Meta)
    if (meta === null) return false
    return (
        meta['deployer.managed_by'] === 'runtime_app_schedule' &&
        meta['deployer.schedule_id'] === sanitizeScheduleLabelValue(scheduleId)
    )
}

export function externalNameFromKubernetesBody(
    body: Record<string, unknown> | null,
    fallback: string
): string {
    const metadata = asRecord(body?.metadata)
    return typeof metadata?.name === 'string' && metadata.name.length > 0
        ? metadata.name
        : fallback
}

export function externalUidFromKubernetesBody(
    body: Record<string, unknown> | null
): string | null {
    const metadata = asRecord(body?.metadata)
    return typeof metadata?.uid === 'string' && metadata.uid.length > 0
        ? metadata.uid
        : null
}

export function externalNameFromNomadJob(
    job: Record<string, unknown> | null,
    fallback: string
): string {
    return typeof job?.Name === 'string' && job.Name.length > 0
        ? job.Name
        : typeof job?.ID === 'string' && job.ID.length > 0
          ? job.ID
          : fallback
}
