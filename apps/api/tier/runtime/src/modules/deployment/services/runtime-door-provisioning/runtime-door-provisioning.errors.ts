import { domainError } from '@n0safe-labs/effect-core'

export type RuntimeDoorProvider = 'kubernetes' | 'nomad'

export type RuntimeDoorRefusalCode =
    | 'namespace_not_allowed'
    | 'namespace_invalid'
    | 'name_invalid'
    | 'ownership_conflict'
    | 'egress_policy_invalid'
    | 'pdb_invalid'
    | 'pdb_replicas_unknown'
    | 'invalid_config'
    | 'mapping_scope_mismatch'
    | 'tenant_scope_mismatch'
    | 'invalid_principal'
    | 'no_runtime_door_resources'
    | 'idempotency_conflict'
    | 'revision_conflict'
    | 'dependency_missing'
    | 'runtime_door_invalid'
    | 'nomad_host_volume_unavailable'
    | 'unsupported'

export const KUBERNETES_MANUAL_PATH =
    'Configure a Kubernetes cluster row in the cluster registry, or set KUBERNETES_API_URL + KUBERNETES_TOKEN (and KUBERNETES_CA_FILE for a private CA) in the runtime environment; then apply the generated manifests manually with `kubectl apply -f <manifest>.yaml` in the bound namespace.'
export const NOMAD_MANUAL_PATH =
    'Set NOMAD_ADDR and NOMAD_TOKEN (plus NOMAD_NAMESPACE/NOMAD_DATACENTER when needed) in the runtime environment, or run the job manually with `nomad job run runtime-job.hcl` in the bound namespace.'
export const KUBERNETES_RUNTIME_DOOR_MANUAL_PATH =
    'Set KUBERNETES_RUNTIME_DOOR_HOST_PATH to the absolute node-local runtime socket directory (for example /var/lib/deployer/node-agent/runtime) and apply the runtime door DaemonSet and ConfigMap manually with `kubectl apply -f runtime-door.yaml` in the bound namespace.'
export const NOMAD_RUNTIME_DOOR_MANUAL_PATH =
    'Register a Nomad host_volume named deployer-runtime in the client host_volume stanza of every Nomad agent configuration (NOMAD_RUNTIME_HOST_VOLUME) and reload the Nomad clients; Nomad exposes no API to provision host volumes.'
export const EGRESS_POLICY_MANUAL_PATH =
    'Configure the deployment network egress policy as mode none (deny all egress), static (a non-empty list of valid IPv4 CIDRs, without 0.0.0.0/0) or platform (same-project sibling pods, DNS and optional static CIDRs), then apply the generated NetworkPolicy manually with `kubectl apply -f networkpolicy.yaml` if needed.'
export const PDB_MANUAL_PATH =
    'Configure a valid PodDisruptionBudget: exactly one of minAvailable or maxUnavailable, a non-negative integer or 0-100% percentage, and a numeric value no larger than the known replicas.'

export class RuntimeDoorProvisioningRefused extends domainError(
    'RuntimeDoorProvisioningRefused',
    'validation'
)<{
    readonly code: RuntimeDoorRefusalCode
    readonly reason: string
    readonly dependency: string | null
    readonly manualPath: string | null
    readonly details: Record<string, unknown> | null
}>() {
    override publicMessage() {
        return this.reason
    }
}

export class RuntimeDoorDependencyMissing extends domainError(
    'RuntimeDoorDependencyMissing',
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

export class RuntimeDoorUpstreamFailed extends domainError(
    'RuntimeDoorUpstreamFailed',
    'bad_gateway'
)<{
    readonly code: 'upstream_failed'
    readonly provider: RuntimeDoorProvider
    readonly operation: string
    readonly status: number | null
    readonly reason: string
}>() {
    override publicMessage() {
        return this.reason
    }
}

export class RuntimeDoorIdempotencyConflict extends domainError(
    'RuntimeDoorIdempotencyConflict',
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

export type RuntimeDoorDomainError =
    | RuntimeDoorProvisioningRefused
    | RuntimeDoorDependencyMissing
    | RuntimeDoorUpstreamFailed
    | RuntimeDoorIdempotencyConflict

export function isRuntimeDoorDomainError(
    error: unknown
): error is RuntimeDoorDomainError {
    if (typeof error !== 'object' || error === null) return false
    const tag = (error as { readonly _tag?: unknown })._tag
    return (
        tag === 'RuntimeDoorProvisioningRefused' ||
        tag === 'RuntimeDoorDependencyMissing' ||
        tag === 'RuntimeDoorUpstreamFailed' ||
        tag === 'RuntimeDoorIdempotencyConflict'
    )
}

export function provisioningRefused(
    code: RuntimeDoorRefusalCode,
    reason: string,
    options: {
        readonly dependency?: string | null
        readonly manualPath?: string | null
        readonly details?: Record<string, unknown> | null
    } = {}
): RuntimeDoorProvisioningRefused {
    return new RuntimeDoorProvisioningRefused({
        code,
        reason,
        dependency: options.dependency ?? null,
        manualPath: options.manualPath ?? null,
        details: options.details ?? null,
    })
}

export function dependencyMissing(input: {
    readonly dependency: string
    readonly manualPath: string
    readonly reason: string
}): RuntimeDoorDependencyMissing {
    return new RuntimeDoorDependencyMissing({
        code: 'dependency_missing',
        dependency: input.dependency,
        manualPath: input.manualPath,
        reason: input.reason,
    })
}

export function upstreamFailed(input: {
    readonly provider: RuntimeDoorProvider
    readonly operation: string
    readonly status?: number | null
    readonly reason: string
}): RuntimeDoorUpstreamFailed {
    return new RuntimeDoorUpstreamFailed({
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
}): RuntimeDoorIdempotencyConflict {
    return new RuntimeDoorIdempotencyConflict({
        code: 'idempotency_conflict',
        operation: input.operation,
        idempotencyKey: input.idempotencyKey,
        reason:
            input.reason ??
            `Idempotency key '${input.idempotencyKey}' was already used for '${input.operation}' with a different request`,
    })
}
