import { domainError } from '@n0safe-labs/effect-core'

/** The id names a runtime capability policy this tenant does not have. */
export class RuntimeAppPolicyNotFoundError extends domainError(
    'RuntimeAppPolicyNotFoundError',
    'not_found'
)<{ readonly policyId: string }>() {
    override publicMessage() {
        return 'That runtime capability policy does not exist. Reload the list and try again.'
    }
}

/** Another row already uses this scope in the organization. */
export class RuntimeAppPolicyScopeTakenError extends domainError(
    'RuntimeAppPolicyScopeTakenError',
    'conflict'
)<{
    readonly scopeKind: string
    readonly scopeRef: string
}>() {
    override publicMessage() {
        return `A ${this.scopeKind} runtime capability policy already exists at this scope.`
    }
}

/** Someone else saved first: the revision the caller read is no longer current. */
export class RuntimeAppPolicyStaleError extends domainError(
    'RuntimeAppPolicyStaleError',
    'conflict'
)<{ readonly expectedRevision: number }>() {
    override publicMessage() {
        return 'This runtime capability policy changed elsewhere since you loaded it. Reload it and apply your edit again.'
    }
}

/** A write broke a rule the contract could not express (scope, feature, scope or procedure). */
export class RuntimeAppPolicyInvalidError extends domainError(
    'RuntimeAppPolicyInvalidError',
    'validation'
)<{ readonly reason: string }>() {
    override publicMessage() {
        return this.reason
    }
}

/** The runtime usage store could not be read; no empty series is fabricated. */
export class RuntimeAppUsageUnavailableError extends domainError(
    'RuntimeAppUsageUnavailableError',
    'dependency_missing'
)() {
    override publicMessage() {
        return 'The runtime usage store is unavailable, so usage cannot be shown.'
    }
}

/** The service is not in this tenant, so its health history is not found. */
export class RuntimeAppHealthServiceNotFoundError extends domainError(
    'RuntimeAppHealthServiceNotFoundError',
    'not_found'
)<{ readonly serviceId: string }>() {
    override publicMessage() {
        return 'That service does not exist in this organization.'
    }
}

/** The runtime health store could not be read; no healthy verdict is fabricated. */
export class RuntimeAppHealthUnavailableError extends domainError(
    'RuntimeAppHealthUnavailableError',
    'dependency_missing'
)() {
    override publicMessage() {
        return 'The runtime health store is unavailable, so health history cannot be shown.'
    }
}
