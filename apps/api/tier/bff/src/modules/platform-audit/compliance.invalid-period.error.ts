import { domainError } from '@n0safe-labs/effect-core'

/**
 * The requested evidence period is malformed or cannot produce a verifiable
 * bundle (`B07`).
 *
 * `validation` (400) is right for a reversed/empty-date period: the request is
 * well-formed JSON but not a window the platform can attest. A period that
 * ends in the future is also refused here because `generatedAt` would precede
 * `period.to` and the verifier would correctly reject the bundle it just made.
 */
export class ComplianceInvalidPeriodError extends domainError(
    'ComplianceInvalidPeriodError',
    'validation'
)<{ readonly reason: string }>() {
    override publicMessage() {
        return this.reason
    }
}
