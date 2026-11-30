import { domainError } from '@n0safe-labs/effect-core'

/**
 * A blocking row cannot be quieted.
 *
 * `conflict`, not `validation`: the request is well-formed and the fingerprint
 * exists — what refuses it is the row's current severity. 32:151-153 says a
 * blocking row must not be hidden without "until fixed", and this contract has no
 * such mode, so the answer is the refusal rather than a silent hide.
 */
export class AttentionRowBlockingError extends domainError(
    'AttentionRowBlockingError',
    'conflict'
)<{ readonly fingerprint: string }>() {
    override publicMessage() {
        return 'A blocking row stays until it is fixed; it cannot be snoozed or dismissed.'
    }
}
