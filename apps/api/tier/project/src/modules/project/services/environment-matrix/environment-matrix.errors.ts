import { domainError } from '@n0safe-labs/effect-core'

/**
 * Typed refusals of the environment override matrix (E03-C).
 *
 * Every error carries a machine-readable `code`, and `publicMessage()`
 * embeds that literal code in the sentence — the wire carries only the
 * message (`declarative.errors.ts` convention), so the code must ride in
 * the text for a client to branch on it.
 */

/** The named environment does not belong to this project. */
export class EnvironmentOverrideEnvironmentMismatch extends domainError(
    'EnvironmentOverrideEnvironmentMismatch',
    'validation'
)<{
    readonly code: 'environment_override_environment_mismatch'
    readonly projectId: string
    readonly environmentId: string
}>() {
    override publicData() {
        return {
            code: this.code,
            projectId: this.projectId,
            environmentId: this.environmentId,
        }
    }
    override publicMessage() {
        return `Environment "${this.environmentId}" does not belong to project "${this.projectId}" (environment_override_environment_mismatch); an override can only target an environment of this project.`
    }
}

/** A variable override names a key the project defaults do not own. */
export class EnvironmentOverrideKeyNotInherited extends domainError(
    'EnvironmentOverrideKeyNotInherited',
    'validation'
)<{
    readonly code: 'environment_override_key_not_inherited'
    readonly key: string
}>() {
    override publicData() {
        return { code: this.code, key: this.key }
    }
    override publicMessage() {
        return `Variable "${this.key}" has no project default to override (environment_override_key_not_inherited); set the project default first, then override it per environment.`
    }
}

/** Replica bounds break `0 <= min <= max <= 100` (integers). */
export class EnvironmentOverrideReplicaRangeInvalid extends domainError(
    'EnvironmentOverrideReplicaRangeInvalid',
    'validation'
)<{
    readonly code: 'environment_override_replica_range_invalid'
    readonly reason: string
}>() {
    override publicData() {
        return { code: this.code, reason: this.reason }
    }
    override publicMessage() {
        return `${this.reason} (environment_override_replica_range_invalid)`
    }
}

/** The value's shape does not match the declared `kind` (or replica key). */
export class EnvironmentOverrideValueKindMismatch extends domainError(
    'EnvironmentOverrideValueKindMismatch',
    'validation'
)<{
    readonly code: 'environment_override_value_kind_mismatch'
    readonly reason: string
}>() {
    override publicData() {
        return { code: this.code, reason: this.reason }
    }
    override publicMessage() {
        return `${this.reason} (environment_override_value_kind_mismatch)`
    }
}

/** A variable key breaks the POSIX-style environment-variable grammar. */
export class EnvironmentOverrideKeyInvalid extends domainError(
    'EnvironmentOverrideKeyInvalid',
    'validation'
)<{
    readonly code: 'environment_override_key_invalid'
    readonly key: string
}>() {
    override publicData() {
        return { code: this.code, key: this.key }
    }
    override publicMessage() {
        return `Variable name "${this.key}" is not a valid environment variable name (environment_override_key_invalid); use [A-Za-z_][A-Za-z0-9_]*.`
    }
}

/** A secret override was sent the mask sentinel or an empty value. */
export class EnvironmentOverrideSecretValueInvalid extends domainError(
    'EnvironmentOverrideSecretValueInvalid',
    'validation'
)<{
    readonly code: 'environment_override_secret_value_invalid'
    readonly key: string
    readonly reason: string
}>() {
    override publicData() {
        return { code: this.code, key: this.key, reason: this.reason }
    }
    override publicMessage() {
        return `${this.reason} (environment_override_secret_value_invalid)`
    }
}

/** Every typed refusal the matrix writes raise on purpose. */
export type EnvironmentMatrixFailure =
    | EnvironmentOverrideEnvironmentMismatch
    | EnvironmentOverrideKeyNotInherited
    | EnvironmentOverrideReplicaRangeInvalid
    | EnvironmentOverrideValueKindMismatch
    | EnvironmentOverrideKeyInvalid
    | EnvironmentOverrideSecretValueInvalid
