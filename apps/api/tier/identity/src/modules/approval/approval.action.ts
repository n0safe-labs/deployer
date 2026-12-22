import { createHash } from 'node:crypto'

/** The procedure namespace baked into every action-bound approval hash. */
const ACTION_HASH_PROCEDURE = 'approval.action'

/**
 * Canonical hash binding an approval to one concrete action (`actionType`, `actionId`,
 * `resourceHash`).
 *
 * Pure and deterministic: the requester and the guard compute the same 64-hex digest from the
 * same triple, so an approval for one resource/tenant/action cannot be replayed for another.
 */
export function approvalActionHash(
    actionType: string,
    actionId: string,
    resourceHash: string
): string {
    return createHash('sha256')
        .update(
            [ACTION_HASH_PROCEDURE, actionType, actionId, resourceHash].join(
                '\u0000'
            )
        )
        .digest('hex')
}
