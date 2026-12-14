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

/**
 * No shared or (for this caller) personal row matches the fingerprint.
 *
 * `not_found`: the fingerprint is well-formed but names no stored evidence —
 * a stale generation, or a personal row belonging to someone else, which the
 * assign path must not reveal.
 */
export class AttentionRowNotFoundError extends domainError(
    'AttentionRowNotFoundError',
    'not_found'
)<{ readonly fingerprint: string }>() {
    override publicMessage() {
        return 'That attention row does not exist.'
    }
}

/**
 * The assignee id is not a visible user.
 *
 * `validation`: identity answered and no such user exists (or the read could
 * not verify them). A name is never invented for an unverified id.
 */
export class AttentionAssigneeInvalidError extends domainError(
    'AttentionAssigneeInvalidError',
    'validation'
)<{ readonly userId: string; readonly reason: string }>() {
    override publicMessage() {
        return this.reason
    }
}

/**
 * A snooze interval the server clock rejects (past, or a blank reason that
 * slipped the contract shape).
 *
 * `validation`: the server, not the client clock, decides when a row returns.
 */
export class AttentionSnoozeInvalidError extends domainError(
    'AttentionSnoozeInvalidError',
    'validation'
)<{ readonly fingerprint: string; readonly reason: string }>() {
    override publicMessage() {
        return this.reason
    }
}
