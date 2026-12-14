import { domainError } from '@n0safe-labs/effect-core'

import type { DevSessionRefusalCode } from './dev-sessions.types'

/**
 * A typed dev-session refusal (D04 shared spec). `code` is what a client
 * switches on; `reason` is the sentence it shows. One class for every code,
 * mirroring `DeploymentRefused` in `core/runtime.errors.ts` — the HTTP
 * category is `conflict` for the family and the precise code travels in the
 * payload, which the BFF preserves verbatim.
 */
export class DevSessionRefused extends domainError(
    'DevSessionRefused',
    'conflict'
)<{
    readonly code: DevSessionRefusalCode
    readonly reason: string
}>() {
    override publicMessage() {
        return this.reason
    }
}

/**
 * The workload provisioner failed after the session row was created. The
 * session is left in state `failed` with a ledger event; this error wraps the
 * provisioner’s reason instead of pretending success. (Not one of the eight
 * spec refusal codes — the contracts worker should add
 * `dev_session_provisioning_failed` or map this class; see D04 report.)
 */
export class DevSessionProvisioningFailed extends domainError(
    'DevSessionProvisioningFailed',
    'conflict'
)<{
    readonly reason: string
}>() {
    override publicMessage() {
        return this.reason
    }
}

/** Capability input that breaks a validation rule (e.g. implicit development kind). */
export class DevSessionInvalid extends domainError(
    'DevSessionInvalid',
    'validation'
)<{
    readonly reason: string
}>() {
    override publicMessage() {
        return this.reason
    }
}
