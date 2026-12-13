import z from 'zod/v4'

import type { ManifestIssue } from '../manifest/schemas'

/**
 * A typed problem on the declarative surface.
 *
 * `code` is stable and machine-readable (a screen filters on it), while
 * `message` is for the operator. The path uses the document's own notation, so
 * `services[0].env.DATABASE_URL` points at the exact field a YAML editor
 * highlights.
 */
export const declarativeDiagnosticSchema = z.object({
    path: z.string(),
    code: z.string(),
    message: z.string(),
    severity: z.enum(['error', 'warning', 'info']),
})
export type DeclarativeDiagnostic = z.infer<
    typeof declarativeDiagnosticSchema
>

export const declarativeDiagnosticListSchema = z.array(
    declarativeDiagnosticSchema
)
export type DeclarativeDiagnosticList = z.infer<
    typeof declarativeDiagnosticListSchema
>

/**
 * Deterministic codes for the manifest planner's issue messages.
 *
 * The planner already speaks in `manifestIssueSchema` (path/message/severity).
 * The declarative surface adds a `code` so a screen does not have to match on
 * prose. The order matters: the first matching fragment wins, and messages
 * that match none are `manifest_invalid`.
 */
const DIAGNOSTIC_CODES: ReadonlyArray<readonly [fragment: string, code: string]> =
    [
        ['Removal never deletes', 'removal_skipped'],
        ['unknown', 'unknown_reference'],
        ['manually owned', 'env_manual'],
        ['Duplicate', 'duplicate'],
        ['supports up to', 'limit_exceeded'],
    ]

export function manifestIssueCode(message: string): string {
    for (const [fragment, code] of DIAGNOSTIC_CODES) {
        if (message.includes(fragment)) return code
    }
    return 'manifest_invalid'
}

/** Map a planner issue onto the declarative diagnostic shape. Pure. */
export function manifestIssueDiagnostic(
    issue: ManifestIssue
): DeclarativeDiagnostic {
    return {
        path: issue.path,
        code: manifestIssueCode(issue.message),
        message: issue.message,
        severity: issue.severity,
    }
}
