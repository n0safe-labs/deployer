import { domainError } from '@n0safe-labs/effect-core'

/** The bundle id names no stored bundle. */
export class DiagnosticBundleNotFoundError extends domainError(
    'DiagnosticBundleNotFoundError',
    'not_found'
)<{ readonly id: string }>() {
    override publicMessage() {
        return 'the diagnostic bundle was not found'
    }
}

/**
 * The bundle exists but carries no archive to download or upload — its
 * collection failed. The sentence carries no collection detail: the stored
 * summary names that, and a reason built from it could echo a secret.
 */
export class DiagnosticBundleNotReadyError extends domainError(
    'DiagnosticBundleNotReadyError',
    'conflict'
)<{ readonly id: string; readonly reason: string }>() {
    override publicMessage() {
        return this.reason
    }
}
