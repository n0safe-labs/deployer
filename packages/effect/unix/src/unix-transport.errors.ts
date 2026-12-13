import { domainError } from '@n0safe-labs/effect-core'

/**
 * Binding the socket failed: the directory, the stale probe, `listen`, the
 * socket permissions or the ready marker.
 *
 * `reason` is the underlying failure's message, kept verbatim so a boot
 * failure names the path and the cause it already named before this error
 * type existed; it contains no credential (bind failures never see one).
 */
export class UnixTransportError extends domainError(
    'UnixTransportError',
    'dependency_missing'
)<{
    readonly reason: string
}>() {
    override publicMessage() {
        return this.reason
    }
}
