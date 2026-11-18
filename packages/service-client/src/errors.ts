import { domainError } from '@n0safe-labs/effect-core'

/** A service did not answer: the connection failed before any HTTP response came back. */
export class ServiceUnreachable extends domainError(
    'ServiceUnreachable',
    'dependency_missing'
)<{
    readonly service: string
    readonly origin: string
    readonly reason: string
}>() {
    override publicMessage() {
        return `Service '${this.service}' (${this.origin}) is unreachable: ${this.reason}`
    }
}

/**
 * A service accepted the connection but did not answer before the deadline.
 *
 * `bad_gateway`, not `dependency_missing`: the peer exists, so the caller is the gateway that failed to get an answer in
 * time. That maps to the `BAD_GATEWAY` code every contract declares (502), so a slow service cannot surface as a 500 the
 * way an untyped timeout would.
 */
export class ServiceTimeout extends domainError(
    'ServiceTimeout',
    'bad_gateway'
)<{
    readonly service: string
    readonly origin: string
    readonly timeoutMs: number
}>() {
    override publicMessage() {
        return `Service '${this.service}' (${this.origin}) did not answer within ${String(this.timeoutMs)} ms`
    }
}
