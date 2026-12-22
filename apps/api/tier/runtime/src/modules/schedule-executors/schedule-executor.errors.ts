import { domainError } from '@n0safe-labs/effect-core'

export type ScheduleExecutorProvider = 'kubernetes' | 'nomad'

export type ScheduleExecutorRefusalCode =
    | 'cron_invalid'
    | 'interval_unsupported'
    | 'name_invalid'
    | 'namespace_invalid'
    | 'namespace_not_allowed'
    | 'placement_mismatch'
    | 'multi_step_unsupported'
    | 'mapping_missing'
    | 'mapping_scope_mismatch'
    | 'ownership_conflict'
    | 'source_unavailable'
    | 'workload_unavailable'
    | 'service_draft'
    | 'invalid_config'

export const KUBERNETES_MANUAL_PATH =
    'Apply the batch/v1 CronJob manually with `kubectl apply -f cronjob.yaml` in the resolved namespace, or configure the Kubernetes cluster connection in the runtime.'
export const NOMAD_MANUAL_PATH =
    'Set NOMAD_ADDR/NOMAD_TOKEN (and NOMAD_NAMESPACE/NOMAD_DATACENTER when needed) in the runtime environment, or run `nomad job run periodic-job.hcl` manually.'
export const OPTIMISTIC_CONCURRENCY_REASON =
    'The schedule executor mapping changed since it was read; reload it and retry.'

export class ScheduleExecutorRefused extends domainError(
    'ScheduleExecutorRefused',
    'validation'
)<{
    readonly code: ScheduleExecutorRefusalCode
    readonly reason: string
    readonly dependency: string | null
    readonly manualPath: string | null
}>() {
    override publicMessage() {
        return this.reason
    }
}

export class ScheduleExecutorDependencyMissing extends domainError(
    'ScheduleExecutorDependencyMissing',
    'dependency_missing'
)<{
    readonly code: 'dependency_missing'
    readonly dependency: string
    readonly manualPath: string
    readonly reason: string
}>() {
    override publicMessage() {
        return this.reason
    }
}

export class ScheduleExecutorUpstreamFailed extends domainError(
    'ScheduleExecutorUpstreamFailed',
    'bad_gateway'
)<{
    readonly code: 'upstream_failed'
    readonly provider: ScheduleExecutorProvider
    readonly operation: string
    readonly status: number | null
    readonly reason: string
}>() {
    override publicMessage() {
        return this.reason
    }
}

export class ScheduleExecutorIdempotencyConflict extends domainError(
    'ScheduleExecutorIdempotencyConflict',
    'conflict'
)<{
    readonly code: 'idempotency_conflict'
    readonly operation: string
    readonly idempotencyKey: string
    readonly reason: string
}>() {
    override publicMessage() {
        return this.reason
    }
}

export type ScheduleExecutorDomainError =
    | ScheduleExecutorRefused
    | ScheduleExecutorDependencyMissing
    | ScheduleExecutorUpstreamFailed
    | ScheduleExecutorIdempotencyConflict

export function isScheduleExecutorDomainError(
    error: unknown
): error is ScheduleExecutorDomainError {
    if (typeof error !== 'object' || error === null) return false
    const tag = (error as { readonly _tag?: unknown })._tag
    return (
        tag === 'ScheduleExecutorRefused' ||
        tag === 'ScheduleExecutorDependencyMissing' ||
        tag === 'ScheduleExecutorUpstreamFailed' ||
        tag === 'ScheduleExecutorIdempotencyConflict'
    )
}

export function executorRefused(
    code: ScheduleExecutorRefusalCode,
    reason: string,
    options: {
        readonly dependency?: string | null
        readonly manualPath?: string | null
    } = {}
): ScheduleExecutorRefused {
    return new ScheduleExecutorRefused({
        code,
        reason,
        dependency: options.dependency ?? null,
        manualPath: options.manualPath ?? null,
    })
}

export function dependencyMissing(input: {
    readonly dependency: string
    readonly manualPath: string
    readonly reason: string
}): ScheduleExecutorDependencyMissing {
    return new ScheduleExecutorDependencyMissing({
        code: 'dependency_missing',
        dependency: input.dependency,
        manualPath: input.manualPath,
        reason: input.reason,
    })
}

export function upstreamFailed(input: {
    readonly provider: ScheduleExecutorProvider
    readonly operation: string
    readonly status?: number | null
    readonly reason: string
}): ScheduleExecutorUpstreamFailed {
    return new ScheduleExecutorUpstreamFailed({
        code: 'upstream_failed',
        provider: input.provider,
        operation: input.operation,
        status: input.status ?? null,
        reason: input.reason,
    })
}

export function idempotencyConflict(input: {
    readonly operation: string
    readonly idempotencyKey: string
    readonly reason?: string
}): ScheduleExecutorIdempotencyConflict {
    return new ScheduleExecutorIdempotencyConflict({
        code: 'idempotency_conflict',
        operation: input.operation,
        idempotencyKey: input.idempotencyKey,
        reason:
            input.reason ??
            `Idempotency key '${input.idempotencyKey}' was already used for '${input.operation}' with a different request`,
    })
}
