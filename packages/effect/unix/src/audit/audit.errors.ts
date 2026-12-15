/** The caller-safe message the transport sends when audit logging is unavailable. */
export const AUDIT_UNAVAILABLE_MESSAGE = 'Audit logging is unavailable'

export type AuditUnavailableErrorOptions = {
    readonly message?: string
}

/**
 * The audit sink is unavailable or failed to record an entry.
 *
 * The transport maps this to a generic 503 `AUDIT_UNAVAILABLE` and never
 * echoes the sink's own message: a failing store can report anything, and its
 * message is not written for the caller. The status and code are fixed so a
 * caller cannot confuse an audit failure with an auth or handler refusal.
 */
export class AuditUnavailableError extends Error {
    readonly status = 503
    readonly code = 'AUDIT_UNAVAILABLE'

    constructor(options: AuditUnavailableErrorOptions = {}) {
        super(options.message ?? AUDIT_UNAVAILABLE_MESSAGE)
        this.name = 'AuditUnavailableError'
    }
}
