import { domainError } from '@n0safe-labs/effect-core'

export const BUILDER_ENROLLMENT_DEPENDENCY = 'builder-member-isolation'
export const BUILDER_ENROLLMENT_MANUAL_PATH =
    'Operator → Fleet → build members (enroll a rootless builder member; never hand it platform secrets, Swarm grants, database URLs or control sockets)'
export const BUILDER_POOL_DEPENDENCY = 'builder-member-pool'
export const BUILDER_POOL_MANUAL_PATH =
    'Operator → Fleet → build members (register an online rootless builder node without a control-plane role)'

/** A builder enrollment tried to carry a control-plane secret, grant, socket or database URL. */
export class BuilderEnrollmentIsolationViolation extends domainError(
    'BuilderEnrollmentIsolationViolation',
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

export class BuilderCapabilityInvalid extends domainError(
    'BuilderCapabilityInvalid',
    'validation'
)<{
    readonly reason: string
    readonly field: string
}>() {
    override publicMessage() {
        return this.reason
    }
}

/** No builder member can accept the job under the requested constraints. */
export class BuilderPoolPlacementRefused extends domainError(
    'BuilderPoolPlacementRefused',
    'dependency_missing'
)<{
    readonly reason: string
    readonly code: string
    readonly dependency: string
    readonly manualPath: string
}>() {
    override publicMessage() {
        return `${this.reason} Dependency: ${this.dependency}. Manual path: ${this.manualPath}`
    }
}
