/**
 * Pure DSAR planning: what an export must contain, and when erasure is
 * refused (`B07`).
 *
 * ── WHY THE SOURCE LIST IS CLOSED ───────────────────────────────────────────
 * A data-subject export that quietly reads "the tables I remembered" is not an
 * export. The union below is the catalogue; {@link planDsarExport} iterates it
 * in order and marks every source either `collected` or `unavailable` with a
 * reason. A source the caller forgot to report becomes `unavailable` too, so
 * omission is visible instead of silent.
 *
 * ── WHY ERASURE IS DECIDED HERE, NOT IN THE CONTROLLER ──────────────────────
 * A refusal is a legal decision with an order. Keeping the order in one pure
 * function means every caller (HTTP, CLI, a future scheduled workflow) gets the
 * same answer, and a test can pin the priority. Audit and DSAR rows are NEVER
 * erased by this workflow: the plan names them as retained with a legal basis,
 * which is the honest answer a DPO reads.
 *
 * ── WHY THIS FILE HAS NO EFFECT ─────────────────────────────────────────────
 * Planning must be testable without a database or a clock. The service does
 * the reads and the writes; this decides what they mean.
 */

/** Every source an export can collect, in the order the artifact presents them. */
export const DSAR_EXPORT_SOURCES = [
    'account',
    'sessions',
    'api-keys',
    'memberships',
    'role-grants',
    'access-reviews',
    'platform-audit',
    'auth-audit',
    'notifications',
] as const

export type DsarExportSource = (typeof DSAR_EXPORT_SOURCES)[number]

export type DsarSourceUnavailable = {
    readonly source: DsarExportSource
    readonly reason: string
}

export type DsarExportSourceStatus = {
    readonly source: DsarExportSource
    readonly status: 'collected' | 'unavailable'
    readonly reason?: string
}

export type DsarExportPlan = {
    readonly sources: readonly DsarExportSourceStatus[]
    /** True only when EVERY source was collected. */
    readonly complete: boolean
    /** Plain-language warnings for the artifact and the audit row. */
    readonly caveats: readonly string[]
}

export function isDsarExportSource(value: string): value is DsarExportSource {
    return (DSAR_EXPORT_SOURCES as readonly string[]).includes(value)
}

/**
 * Plan an export from what the readers reported.
 *
 * `unavailable` wins over `available` for the same source: a reader that says
 * it could not read a source must not be contradicted by another that claims
 * an empty success. A source named by neither list is reported as unavailable
 * with `reason`, because "not mentioned" is not "empty".
 */
export function planDsarExport(
    available: readonly DsarExportSource[],
    unavailable: readonly DsarSourceUnavailable[]
): DsarExportPlan {
    const unavailableBySource = new Map<DsarExportSource, string>()
    for (const entry of unavailable) {
        unavailableBySource.set(entry.source, entry.reason)
    }
    const availableSet = new Set(available)

    const sources: DsarExportSourceStatus[] = DSAR_EXPORT_SOURCES.map(
        (source) => {
            const reason = unavailableBySource.get(source)
            if (reason !== undefined) {
                return { source, status: 'unavailable', reason }
            }
            if (availableSet.has(source)) {
                return { source, status: 'collected' }
            }
            return {
                source,
                status: 'unavailable',
                reason: 'No reader reported this source, so the export did not collect it.',
            }
        }
    )

    const missing = sources.filter(
        (entry) => entry.status === 'unavailable'
    ).length
    const complete = missing === 0
    return {
        sources,
        complete,
        caveats: complete
            ? []
            : [
                  `The export is incomplete: ${String(missing)} of ${String(sources.length)} sources could not be read.`,
              ],
    }
}

export type DsarRefusalCode =
    | 'legal-hold'
    | 'sole-organization-owner'
    | 'self-request'
    | 'open-access-review'

export type DsarHold = {
    readonly id: string
    readonly reason: string
    readonly scope: string
}

export type DsarErasureDecisionInput = {
    readonly subjectUserId: string
    readonly subjectEmail: string
    readonly requestedBy: string
    /** The requester is the subject. An admin must not erase themselves through this workflow. */
    readonly isSelf: boolean
    readonly holds: readonly DsarHold[]
    readonly isSoleOrganizationOwner: boolean
    readonly hasOpenAccessReview: boolean
}

export type DsarErasureDecision =
    | { readonly allowed: true }
    | {
          readonly allowed: false
          readonly code: 'legal-hold'
          readonly reason: string
          readonly holdIds: readonly string[]
      }
    | {
          readonly allowed: false
          readonly code: Exclude<DsarRefusalCode, 'legal-hold'>
          readonly reason: string
      }

/**
 * Decide an erasure request.
 *
 * PRIORITY (documented, and tested): legal-hold → sole organization owner →
 * self-request → open access review. The order is not arbitrary: an
 * evidentiary hold is the platform's duty even when the requester is entitled
 * to ask, so it is checked first and names the hold ids. The remaining rules
 * protect the tenant and the review, in that order of blast radius.
 */
export function decideDsarErasure(
    input: DsarErasureDecisionInput
): DsarErasureDecision {
    if (input.holds.length > 0) {
        const reasons = input.holds
            .map((hold) => `${hold.scope}: ${hold.reason}`)
            .join('; ')
        return {
            allowed: false,
            code: 'legal-hold',
            reason: `A legal hold preserves evidence covered by this request: ${reasons}.`,
            holdIds: input.holds.map((hold) => hold.id),
        }
    }

    if (input.isSoleOrganizationOwner) {
        return {
            allowed: false,
            code: 'sole-organization-owner',
            reason: 'The subject is the sole owner of an organization. Transfer ownership before erasing the account.',
        }
    }

    if (input.isSelf) {
        return {
            allowed: false,
            code: 'self-request',
            reason: 'An administrator cannot erase their own account through the DSAR workflow. Ask another administrator.',
        }
    }

    if (input.hasOpenAccessReview) {
        return {
            allowed: false,
            code: 'open-access-review',
            reason: 'An access review is open for the subject. Complete or close the review before erasing the account so its decisions are not destroyed.',
        }
    }

    return { allowed: true }
}

export type ErasureRedactionTable =
    'user' | 'organization_member' | 'session' | 'apikey' | 'passkey'

export type ErasureRedaction = {
    readonly table: ErasureRedactionTable
    readonly fields: readonly string[]
    readonly strategy: 'anonymise' | 'delete'
    /** Why this is the right operation, in one sentence. */
    readonly note: string
}

export type ErasureRetainedTable =
    | 'platform_audit_events'
    | 'auth_audit_events'
    | 'dsar_requests'
    | 'access_review_items'

export type ErasureRetention = {
    readonly table: ErasureRetainedTable
    readonly fields: readonly string[]
    /** The GDPR article or other basis that permits retention. */
    readonly legalBasis: string
    readonly note: string
}

export type ErasureRedactionPlan = {
    readonly subjectUserId: string
    /** Rows whose personal fields are anonymised or deleted by the erasure. */
    readonly redactions: readonly ErasureRedaction[]
    /** Rows that are deliberately kept; every one names a legal basis. */
    readonly retained: readonly ErasureRetention[]
}

/**
 * What an allowed erasure will actually do.
 *
 * This is a closed plan, not a query: Phase B executes exactly these steps
 * through the identity erase port, and the DSAR artifact records the list the
 * DPO was shown. `user` is anonymised rather than deleted because the id is
 * referenced by retained audit rows; sessions, keys and passkeys are deleted
 * because they are live credentials with no evidentiary value.
 */
export function planErasureRedactions(
    subjectUserId: string
): ErasureRedactionPlan {
    return {
        subjectUserId,
        redactions: [
            {
                table: 'user',
                fields: ['email', 'name', 'image'],
                strategy: 'anonymise',
                note: `The email becomes deleted-${subjectUserId}@invalid.example, the name becomes "Deleted user" and the image is cleared. The id stays as the pseudonym retained audit rows reference.`,
            },
            {
                table: 'organization_member',
                fields: ['id', 'organization_id', 'user_id', 'role'],
                strategy: 'delete',
                note: 'Memberships end with the account. Ownership transfer is checked before this plan is allowed.',
            },
            {
                table: 'session',
                fields: ['id', 'token', 'ip_address', 'user_agent'],
                strategy: 'delete',
                note: 'Live sessions are credentials; deleting them ends access immediately.',
            },
            {
                table: 'apikey',
                fields: ['id', 'key', 'name', 'reference_id'],
                strategy: 'delete',
                note: 'API keys are live credentials. Their audit trail (creation/revocation events) is retained separately.',
            },
            {
                table: 'passkey',
                fields: ['id', 'name', 'credential_id', 'public_key'],
                strategy: 'delete',
                note: 'Passkeys are authentication credentials with no evidentiary value after erasure.',
            },
        ],
        retained: [
            {
                table: 'platform_audit_events',
                fields: [
                    'actor_user_id',
                    'actor_label',
                    'ip',
                    'user_agent',
                    'action',
                    'resource_id',
                ],
                legalBasis:
                    'GDPR Art.17(3)(b) and (e): legal obligation and the establishment/exercise/defence of legal claims; the trail is the evidence of privileged platform actions.',
                note: 'Rows stay append-only and hash-chained. Access is restricted to audit readers; the actor id is a pseudonym once the user row is anonymised.',
            },
            {
                table: 'auth_audit_events',
                fields: ['actor_id', 'target_id', 'ip', 'user_agent', 'action'],
                legalBasis:
                    'GDPR Art.17(3)(b) and (e): security-event evidence and legal claims.',
                note: 'Authentication history is retained for the same reason as the platform trail.',
            },
            {
                table: 'dsar_requests',
                fields: [
                    'subject_user_id',
                    'subject_email',
                    'kind',
                    'status',
                    'refusal_code',
                ],
                legalBasis:
                    'GDPR Art.5(2) and Art.24: accountability for handling the request itself.',
                note: 'The request log proves the erasure was asked for, decided and executed; it is not erased by the erasure.',
            },
            {
                table: 'access_review_items',
                fields: ['subject_user_id', 'decision', 'reviewed_at'],
                legalBasis:
                    'GDPR Art.17(3)(b) and Art.32: evidence of access decisions and security of processing.',
                note: 'Historical access decisions stay readable; the subject id is pseudonymous after the user row is anonymised.',
            },
        ],
    }
}
