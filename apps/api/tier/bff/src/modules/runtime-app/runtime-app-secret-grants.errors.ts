import { domainError } from '@n0safe-labs/effect-core'

export class RuntimeAppSecretGrantNotFoundError extends domainError(
    'RuntimeAppSecretGrantNotFoundError',
    'not_found'
)<{ readonly grantId: string }>() {
    override publicMessage() {
        return 'That secret grant does not exist in this organization.'
    }
}

export class RuntimeAppSecretGrantConflictError extends domainError(
    'RuntimeAppSecretGrantConflictError',
    'conflict'
)<{ readonly reason: 'grant_exists' }>() {
    override publicMessage() {
        return 'A secret grant already exists for that scope and secret reference.'
    }
}

export class RuntimeAppSecretGrantStaleError extends domainError(
    'RuntimeAppSecretGrantStaleError',
    'conflict'
)<{ readonly expectedRevision: number }>() {
    override publicMessage() {
        return 'This secret grant changed elsewhere since you loaded it. Reload it and try again.'
    }
}

export class RuntimeAppSecretGrantInvalidError extends domainError(
    'RuntimeAppSecretGrantInvalidError',
    'validation'
)<{ readonly reason: string }>() {
    override publicMessage() {
        return this.reason
    }
}
