import { createHash } from 'node:crypto'

import type { Effect } from 'effect'

import type { AuditUnavailableError } from './audit.errors'

/** Whether an audited call was admitted, refused, or failed. */
export type UnixAuditDecision = 'allowed' | 'denied' | 'error'

/**
 * One immutable audit record for an authenticated app-door call.
 *
 * Deliberately contains only verified principal identifiers, request metadata
 * and a target hash: no bearer token, no authorization header, no raw headers,
 * no body, no query string and no secret value can be represented here. The
 * `method` + `pathname` pair is committed through `targetHash`; callers that
 * need the raw pathname for diagnostics still get only the pathname (never the
 * query).
 */
export type UnixAuditEntry = {
    readonly workloadId: string
    readonly serviceId: string
    readonly deploymentId: string
    readonly projectId: string
    readonly environment: string
    /** The verified node the workload was admitted on. */
    readonly nodeId: string
    /** Policy-provided action, or the procedure path label when no policy supplied one. */
    readonly action: string
    /** The procedure path label under the mount prefix, e.g. `/v1/meta`. */
    readonly procedure: string
    readonly method: string
    /** URL pathname only; never the query string. */
    readonly pathname: string
    /** Required scope from the policy decision, or null when none was provided. */
    readonly scope: string | null
    readonly decision: UnixAuditDecision
    /** Final HTTP status, or null for the pre-handler admission record of a mutation. */
    readonly status: number | null
    /** Caller-safe machine error code, or null when the call succeeded. */
    readonly errorCode: string | null
    /** SHA-256 hex over the canonical method + pathname pair. */
    readonly targetHash: string
    readonly requestId: string
    /** Epoch milliseconds from Effect's `Clock`. */
    readonly occurredAt: number
}

export const UNIX_AUDIT_TARGET_HASH_VERSION = 'unix-audit-target/v1'

/**
 * Canonical target hash for an audit entry: SHA-256 hex over a positional,
 * versioned JSON array of the upper-cased method and pathname. Query strings,
 * headers, bodies and tokens never enter this input.
 */
export function unixAuditTargetHash(method: string, pathname: string): string {
    return createHash('sha256')
        .update(
            JSON.stringify([
                UNIX_AUDIT_TARGET_HASH_VERSION,
                method.toUpperCase(),
                pathname,
            ]),
            'utf8'
        )
        .digest('hex')
}

/** What yielding the optional audit port hands the transport. */
export type UnixAuditSinkShape = {
    readonly record: (
        entry: UnixAuditEntry
    ) => Effect.Effect<void, AuditUnavailableError>
}
