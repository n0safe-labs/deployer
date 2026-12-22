import { domainError } from '@n0safe-labs/effect-core'

export type ReleaseGateRefusalCode =
    | 'deployment_scope_mismatch'
    | 'candidate_target_missing'
    | 'candidate_target_invalid'
    | 'check_plan_invalid'
    | 'too_many_checks'
    | 'http_target_missing'
    | 'http_target_invalid'
    | 'tcp_target_missing'
    | 'tcp_target_invalid'
    | 'script_target_missing'
    | 'script_target_unavailable'
    | 'script_adapter_failed'
    | 'check_refused'
    | 'not_configured'

export type SmokeGateNotRunStatus =
    'not_run' | 'not_configured' | 'refused' | 'pending' | 'running'

export class ReleaseGateRefused extends domainError(
    'ReleaseGateRefused',
    'validation'
)<{
    readonly code: ReleaseGateRefusalCode
    readonly reason: string
    readonly dependency: string | null
    readonly manualPath: string | null
}>() {
    override publicMessage() {
        return this.reason
    }
}

export class SmokeGateFailed extends domainError(
    'SmokeGateFailed',
    'conflict'
)<{
    readonly code: 'smoke_gate_failed'
    readonly reason: string
    readonly deploymentId: string
    readonly runId: string | null
    readonly failedChecks: readonly string[]
}>() {
    override publicMessage() {
        return this.reason
    }
}

export class SmokeGateNotRun extends domainError(
    'SmokeGateNotRun',
    'conflict'
)<{
    readonly code: 'smoke_gate_not_run'
    readonly reason: string
    readonly deploymentId: string
    readonly runId: string | null
    readonly status: SmokeGateNotRunStatus
    readonly refusalCode: string | null
}>() {
    override publicMessage() {
        return this.reason
    }
}

export class ReleaseGateStorageFailed extends domainError(
    'ReleaseGateStorageFailed',
    'bad_gateway'
)<{
    readonly reason: string
}>() {
    override publicMessage() {
        return this.reason
    }
}

export type ReleaseGateDomainError =
    | ReleaseGateRefused
    | SmokeGateFailed
    | SmokeGateNotRun
    | ReleaseGateStorageFailed

export function isReleaseGateDomainError(
    error: unknown
): error is ReleaseGateDomainError {
    if (typeof error !== 'object' || error === null) return false
    const tag = (error as { readonly _tag?: unknown })._tag
    return (
        tag === 'ReleaseGateRefused' ||
        tag === 'SmokeGateFailed' ||
        tag === 'SmokeGateNotRun' ||
        tag === 'ReleaseGateStorageFailed'
    )
}

export function releaseGateRefused(
    code: ReleaseGateRefusalCode,
    reason: string,
    options: {
        readonly dependency?: string | null
        readonly manualPath?: string | null
    } = {}
): ReleaseGateRefused {
    return new ReleaseGateRefused({
        code,
        reason,
        dependency: options.dependency ?? null,
        manualPath: options.manualPath ?? null,
    })
}

export function smokeGateFailed(input: {
    readonly deploymentId: string
    readonly runId: string | null
    readonly failedChecks: readonly string[]
    readonly reason: string
}): SmokeGateFailed {
    return new SmokeGateFailed({
        code: 'smoke_gate_failed',
        deploymentId: input.deploymentId,
        runId: input.runId,
        failedChecks: [...input.failedChecks],
        reason: input.reason,
    })
}

export function smokeGateNotRun(input: {
    readonly deploymentId: string
    readonly runId?: string | null
    readonly status: SmokeGateNotRunStatus
    readonly refusalCode?: string | null
    readonly reason: string
}): SmokeGateNotRun {
    return new SmokeGateNotRun({
        code: 'smoke_gate_not_run',
        deploymentId: input.deploymentId,
        runId: input.runId ?? null,
        status: input.status,
        refusalCode: input.refusalCode ?? null,
        reason: input.reason,
    })
}

export function releaseGateStorageFailed(
    reason: string
): ReleaseGateStorageFailed {
    return new ReleaseGateStorageFailed({ reason })
}
