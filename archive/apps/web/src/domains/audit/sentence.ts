import type { AuthAuditEventRow } from '@deployer/identity-contracts'

/**
 * A sentence per audit row (WEB-079).
 *
 * The API returns `action` as a machine name. An operator scanning the log
 * needs "changed the role of <user>", not `role-change`. Unknown actions fall
 * back to the raw name rather than a guessed verb: a wrong sentence is worse
 * than an ugly one.
 */
const VERBS: Record<string, string> = {
    'sign-in': 'signed in',
    'sign-out': 'signed out',
    'user-created': 'created user',
    'user-deleted': 'deleted user',
    'email-change': 'changed the email of',
    'role-change': 'changed the role of',
    'access-denied': 'was refused access as',
    'role-created': 'created role',
    'role-updated': 'changed role',
    'role-deleted': 'deleted role',
    ban: 'banned',
    unban: 'unbanned',
    'password-changed': 'changed the password of',
    'session-revoked': 'revoked a session of',
    'two-factor-enabled': 'enabled two-factor for',
    'passkey-added': 'added a passkey to',
    'api-key-created': 'created an API key for',
    'api-key-revoked': 'revoked an API key of',
    'invite-created': 'invited',
    'invite-accepted': 'accepted the invitation for',
    'device-approved': 'approved a device for',
    'impersonation-start': 'started impersonating',
    'impersonation-stop': 'stopped impersonating',
    'impersonation-writes-enabled': 'let an impersonation write as',
    'approval-requested': 'asked for approval of',
    'approval-decided': 'decided an approval for',
    'approval-consumed': 'used an approval for',
}

/** Short enough to read in a table cell, stable for a UUID; the full id stays in `title`. */
export function shortId(id: string): string {
    return id.length > 12 ? `${id.slice(0, 8)}…` : id
}

export function auditSentence(
    row: Pick<AuthAuditEventRow, 'action' | 'targetId'> & {
        /** Resolved display label for the actor, already classified by `auditActor`. */
        actor: string
    }
): string {
    const verb = VERBS[row.action] ?? `did ${row.action} on`
    return row.targetId === null
        ? `${row.actor} ${verb}`
        : `${row.actor} ${verb} ${shortId(row.targetId)}`
}
