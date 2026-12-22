import { domainError } from '@n0safe-labs/effect-core'

/** The binding id does not exist inside the caller's tenant. */
export class RuntimeAppPlatformSecretBindingNotFoundError extends domainError(
    'RuntimeAppPlatformSecretBindingNotFoundError',
    'not_found'
)<{ readonly bindingId: string }>() {
    override publicMessage() {
        return 'That platform secret binding does not exist in this organization.'
    }
}

/** An active binding already exists for the service/deployment/secret. */
export class RuntimeAppPlatformSecretBindingConflictError extends domainError(
    'RuntimeAppPlatformSecretBindingConflictError',
    'conflict'
)<{ readonly reason: string }>() {
    override publicMessage() {
        return 'An active platform secret binding already exists for this service, deployment and secret.'
    }
}

/** Create input refers to a service, environment, grant, secret or version that cannot be bound. */
export class RuntimeAppPlatformSecretBindingInvalidError extends domainError(
    'RuntimeAppPlatformSecretBindingInvalidError',
    'validation'
)<{ readonly reason: string }>() {
    override publicMessage() {
        return this.reason
    }
}

/** Binding needs the platform-secret store, which is unavailable. */
export class RuntimeAppPlatformSecretBindingUnavailableError extends domainError(
    'RuntimeAppPlatformSecretBindingUnavailableError',
    'dependency_missing'
)<{ readonly reason: string }>() {
    override publicMessage() {
        return `Platform secret binding operation unavailable: ${this.reason}`
    }
}
