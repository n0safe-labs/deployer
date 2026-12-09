import { Context, type Effect } from 'effect'

/**
 * The one audit write the compliance service is allowed to make (`B07`).
 *
 * ── WHY A NARROW PORT ───────────────────────────────────────────────────────
 * `ComplianceService` must record a semantic action when it generates a bundle
 * or decides a DSAR, but it must not depend on the big `PlatformAuditService`
 * shape (which would pull the whole audit module into every test and make a
 * second appender possible). This port names only `record`, and Phase B wires
 * it to `PlatformAuditService.recordQuietly`, the method whose contract is
 * already "never fail the request this event describes".
 *
 * ── WHY THE INPUT MIRRORS PlatformAuditEventInput ───────────────────────────
 * It carries exactly the fields the recorder needs and nothing free-form
 * beyond the allowlisted metadata keys. A compliance event never contains a
 * bundle payload, an email address or an artifact; the bundle/request id is the
 * reference a reader follows.
 */
export type AuditRecorderMetadata = {
    readonly method?: string
    readonly path?: string
    readonly status?: number
    readonly changedKeys?: readonly string[]
}

/** The four semantic actions this feature may record; adding one is a deliberate vocabulary change. */
export type ComplianceAuditAction =
    | 'evidence-bundle-generated'
    | 'dsar-exported'
    | 'dsar-erasure-refused'
    | 'dsar-erasure-completed'

export type ComplianceAuditRecord = {
    readonly actorUserId?: string | null
    readonly actorLabel: string
    readonly action: ComplianceAuditAction
    readonly resourceType: string
    readonly resourceId?: string | null
    readonly summary: string
    readonly metadata?: AuditRecorderMetadata | undefined
}

export type AuditRecorderPortShape = {
    /** Must never fail: a log warning is the caller's fallback, as in `recordQuietly`. */
    readonly record: (input: ComplianceAuditRecord) => Effect.Effect<void>
}

export class AuditRecorderPort extends Context.Service<
    AuditRecorderPort,
    AuditRecorderPortShape
>()('bff/AuditRecorderPort') {}
