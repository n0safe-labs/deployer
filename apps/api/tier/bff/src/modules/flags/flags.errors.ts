import { domainError } from '@n0safe-labs/effect-core'

/**
 * The id names a flag this tenant does not have.
 *
 * `not_found`, not `validation`: the id is well formed but the row is gone or
 * belongs to another organization. The screen then re-reads the list instead of
 * offering a control that would be refused again.
 */
export class FeatureFlagNotFoundError extends domainError(
    'FeatureFlagNotFoundError',
    'not_found'
)<{ readonly flagId: string }>() {
    override publicMessage() {
        return 'That feature flag does not exist. Reload the list and try again.'
    }
}

/**
 * Another row already uses this key at the same scope.
 *
 * `conflict` (409): a key may have a platform row and a service override, but
 * not two rows at the same scope. The message names the scope, because that is
 * what the person has to change.
 */
export class FeatureFlagKeyTakenError extends domainError(
    'FeatureFlagKeyTakenError',
    'conflict'
)<{
    readonly key: string
    readonly scopeKind: string
    readonly scopeRef: string
}>() {
    override publicMessage() {
        return `The key “${this.key}” is already used by a ${this.scopeKind} flag at this scope.`
    }
}

/**
 * Someone else saved first: the version the caller read is no longer current.
 *
 * `conflict` (409). The phrase "changed elsewhere" is deliberate: it is not a
 * validation problem with the edit, it is a second writer.
 */
export class FeatureFlagStaleError extends domainError(
    'FeatureFlagStaleError',
    'conflict'
)<{ readonly expectedRowVersion: number }>() {
    override publicMessage() {
        return 'This flag changed elsewhere since you loaded it. Reload it and apply your edit again.'
    }
}

/** A write broke a rule the contract could not express (scope coherence, kind/value). */
export class FeatureFlagInvalidError extends domainError(
    'FeatureFlagInvalidError',
    'validation'
)<{ readonly reason: string }>() {
    override publicMessage() {
        return this.reason
    }
}

/** The schedule id names no schedule in this tenant (or it was cascaded away). */
export class FeatureFlagScheduleNotFoundError extends domainError(
    'FeatureFlagScheduleNotFoundError',
    'not_found'
)<{ readonly scheduleId: string }>() {
    override publicMessage() {
        return 'That scheduled flag change does not exist. Reload the schedule list and try again.'
    }
}

/** The caller is not an administrator or an active approval delegate. */
export class FeatureFlagForbiddenError extends domainError(
    'FeatureFlagForbiddenError',
    'forbidden'
)<{ readonly reason: string }>() {
    override publicMessage() {
        return this.reason
    }
}

/** A delegation id names no delegation in this tenant. */
export class FeatureFlagDelegationNotFoundError extends domainError(
    'FeatureFlagDelegationNotFoundError',
    'not_found'
)<{ readonly delegationId: string }>() {
    override publicMessage() {
        return 'That approval delegation does not exist. Reload the delegation list and try again.'
    }
}
