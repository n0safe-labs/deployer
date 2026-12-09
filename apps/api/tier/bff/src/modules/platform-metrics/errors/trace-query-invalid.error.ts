import { domainError } from '@n0safe-labs/effect-core'

/** The path did not carry a well-formed trace id; a retry with the same id cannot work. */
export class TraceQueryInvalidError extends domainError(
    'TraceQueryInvalidError',
    'validation'
)<{ readonly traceId: string }>() {
    override publicMessage() {
        return 'a trace id is 32 hexadecimal characters'
    }
}
