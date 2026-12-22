import { domainError } from '@n0safe-labs/effect-core'

export const BUILD_SANDBOX_DEPENDENCY = 'isolated-build-worker'
export const BUILD_SANDBOX_MANUAL_PATH =
    'Operator → Runtime → build sandbox pool (register a rootless BuildKit builder without control-plane sockets or credentials)'
export const BUILD_SANDBOX_EGRESS_DEPENDENCY = 'egress-allowlist'
export const BUILD_SANDBOX_EGRESS_MANUAL_PATH =
    'Operator → Network → egress policy (allowlist the git host and registries; metadata, loopback and control-plane ranges stay denied)'
export const BUILD_SANDBOX_STORE_DEPENDENCY = 'runtime-database'
export const BUILD_SANDBOX_STORE_MANUAL_PATH =
    'Operator → Runtime → database (verify the shared runtime database is reachable and migration 0402_build_sandbox_pool is applied)'
export const BUILD_SANDBOX_ATTESTATION_DEPENDENCY = 'build-attestation-signer'
export const BUILD_SANDBOX_ATTESTATION_MANUAL_PATH =
    'Operator → Runtime → build sandbox pool (configure the Ed25519 builder attestation signer and enroll the builder public key)'

/** A builder registration or worker spec carried control-plane credentials, a control socket or weak isolation. */
export class BuildWorkerIsolationViolation extends domainError(
    'BuildWorkerIsolationViolation',
    'forbidden'
)<{
    readonly reason: string
    readonly field: string
    readonly dependency: string
    readonly manualPath: string
}>() {
    override publicMessage() {
        return `${this.reason} Dependency: ${this.dependency}. Manual path: ${this.manualPath}`
    }
}

/** No eligible builder worker carries every capability the job requires. */
export class BuildWorkerCapabilityMissing extends domainError(
    'BuildWorkerCapabilityMissing',
    'dependency_missing'
)<{
    readonly reason: string
    readonly dependency: string
    readonly manualPath: string
    readonly requiredCapabilities: readonly string[]
    readonly missingCapabilities: readonly string[]
    readonly workerId: string | null
}>() {
    override publicMessage() {
        return `${this.reason} Missing capabilities: ${this.missingCapabilities.join(', ')}. Dependency: ${this.dependency}. Manual path: ${this.manualPath}`
    }
}

/** No online rootless builder with spare capacity is available in the organization. */
export class BuildWorkerUnavailable extends domainError(
    'BuildWorkerUnavailable',
    'dependency_missing'
)<{
    readonly reason: string
    readonly code: string
    readonly dependency: string
    readonly manualPath: string
    readonly workerId: string | null
}>() {
    override publicMessage() {
        return `${this.reason} Dependency: ${this.dependency}. Manual path: ${this.manualPath}`
    }
}

/** A job cannot be dispatched as requested (terminal state, draining/revoked worker, exhausted attempts). */
export class BuildSandboxDispatchRefused extends domainError(
    'BuildSandboxDispatchRefused',
    'conflict'
)<{
    readonly reason: string
    readonly code: string
    readonly dependency: string
    readonly manualPath: string
    readonly jobId: string | null
    readonly workerId: string | null
}>() {
    override publicMessage() {
        return `${this.code}: ${this.reason}. Dependency: ${this.dependency}. Manual path: ${this.manualPath}`
    }
}

/** The requested build egress policy is not a bounded default-deny allowlist. */
export class BuildEgressPolicyInvalid extends domainError(
    'BuildEgressPolicyInvalid',
    'validation'
)<{
    readonly reason: string
    readonly field: string
    readonly dependency: string
    readonly manualPath: string
}>() {
    override publicMessage() {
        return `${this.reason} Dependency: ${this.dependency}. Manual path: ${this.manualPath}`
    }
}

/** A build attestation is malformed, tampered with, signed by the wrong key or bound to another job. */
export class BuildAttestationInvalid extends domainError(
    'BuildAttestationInvalid',
    'validation'
)<{
    readonly reason: string
    readonly code: string
}>() {
    override publicMessage() {
        return `${this.code}: ${this.reason}`
    }
}

/** The caller no longer holds the job lease (expired, superseded or another owner). */
export class BuildJobLeaseLost extends domainError(
    'BuildJobLeaseLost',
    'conflict'
)<{
    readonly reason: string
    readonly jobId: string
    readonly leaseOwner: string
}>() {
    override publicMessage() {
        return this.reason
    }
}

/** The shared runtime database could not persist or read build sandbox pool state. */
export class BuildSandboxStoreUnavailable extends domainError(
    'BuildSandboxStoreUnavailable',
    'dependency_missing'
)<{
    readonly reason: string
    readonly dependency: string
    readonly manualPath: string
    readonly operation: string
}>() {
    override publicMessage() {
        return `${this.reason} Dependency: ${this.dependency}. Manual path: ${this.manualPath}`
    }
}
