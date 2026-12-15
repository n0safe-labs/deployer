import { domainError } from '@n0safe-labs/effect-core'

/** The certificate or key bytes break a PEM/hostname rule; `reason` is written for the client. */
export class TlsCertificateInvalid extends domainError(
    'TlsCertificateInvalid',
    'validation'
)<{
    readonly reason: string
}>() {
    override publicMessage() {
        return this.reason
    }
}

/** No certificate version exists for the requested id. */
export class TlsCertificateNotFound extends domainError(
    'TlsCertificateNotFound',
    'not_found'
)<{
    readonly certificateId: string
}>() {
    override publicMessage() {
        return `TLS certificate '${this.certificateId}' was not found.`
    }
}

/** The certificate cannot be changed or assigned in its current state. */
export class TlsCertificateConflict extends domainError(
    'TlsCertificateConflict',
    'conflict'
)<{
    readonly reason: string
}>() {
    override publicMessage() {
        return this.reason
    }
}
