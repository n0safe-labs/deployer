import { domainError } from '@n0safe-labs/effect-core'

import type { GuardrailValidationIssue } from '@deployer/auth/permissions'

/** The policy payload breaks a rule about what a guardrail policy is. */
export class GuardrailInvalid extends domainError(
    'GuardrailInvalid',
    'validation'
)<{
    readonly reason: string
    readonly issues?: readonly GuardrailValidationIssue[]
}>() {
    override publicMessage() {
        return this.reason
    }
}

/** No stored guardrail policy has this id. */
export class GuardrailNotFound extends domainError(
    'GuardrailNotFound',
    'not_found'
)<{
    readonly id: string
}>() {
    override publicData() {
        return { id: this.id }
    }
    override publicMessage() {
        return `guardrail policy "${this.id}" was not found`
    }
}

/** A built-in policy may be tuned (mode) but never deleted or structurally rewritten. */
export class GuardrailBuiltinProtected extends domainError(
    'GuardrailBuiltinProtected',
    'forbidden'
)<{
    readonly id: string
    readonly action: 'delete' | 'update'
    readonly reason: string
}>() {
    override publicMessage() {
        return this.reason
    }
}

/** The platform secret needed to sign/verify policy bundles is absent. */
export class GuardrailBundleSigningUnavailable extends domainError(
    'GuardrailBundleSigningUnavailable',
    'dependency_missing'
)<{
    readonly env: string
    readonly manualPath: string
    readonly reason: string
}>() {
    override publicData() {
        return { env: this.env, manualPath: this.manualPath }
    }
    override publicMessage() {
        return `${this.reason}; env: ${this.env}; manual path: ${this.manualPath}`
    }
}

/** The guardrail store (or the authorization snapshot it reads) could not answer. */
export class GuardrailRepositoryFailure extends domainError(
    'GuardrailRepositoryFailure',
    'dependency_missing'
)<{
    readonly cause: unknown
    readonly reason?: string
}>() {
    override publicMessage() {
        return this.reason ?? 'the guardrail store is unavailable'
    }
}

export type GuardrailFailure =
    | GuardrailInvalid
    | GuardrailNotFound
    | GuardrailBuiltinProtected
    | GuardrailBundleSigningUnavailable
    | GuardrailRepositoryFailure
