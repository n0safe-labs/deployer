import { domainError } from '@n0safe-labs/effect-core'

export class RuntimeAppPeerGrantNotFoundError extends domainError(
    'RuntimeAppPeerGrantNotFoundError',
    'not_found'
)<{ readonly grantId: string }>() {
    override publicMessage() {
        return 'That peer grant does not exist in this organization.'
    }
}

export class RuntimeAppPeerGrantConflictError extends domainError(
    'RuntimeAppPeerGrantConflictError',
    'conflict'
)<{ readonly reason: string }>() {
    override publicMessage() {
        return 'An active peer grant already exists for this source, target and environment.'
    }
}

export class RuntimeAppPeerGrantStaleError extends domainError(
    'RuntimeAppPeerGrantStaleError',
    'conflict'
)<{ readonly expectedRevision: number }>() {
    override publicMessage() {
        return 'This peer grant changed elsewhere since you loaded it. Reload it and try again.'
    }
}

export class RuntimeAppPeerGrantInvalidError extends domainError(
    'RuntimeAppPeerGrantInvalidError',
    'validation'
)<{ readonly reason: string }>() {
    override publicMessage() {
        return this.reason
    }
}
