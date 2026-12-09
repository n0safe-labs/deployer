/**
 * The versioned control map an evidence bundle attests against (`B07`).
 *
 * ── WHAT THIS FILE IS ───────────────────────────────────────────────────────
 * A CLOSED, code-owned list of controls and the evidence each one needs. It is
 * deliberately pure: no Effect, no database, no environment. A bundle's
 * `controlMapVersion` names this exact list, so a verifier can tell which
 * questions the bundle answered without trusting the bundle's own prose.
 *
 * ── WHY SELECTORS, NOT QUERIES ──────────────────────────────────────────────
 * A control states WHAT it needs, not HOW to read it. The service resolves a
 * selector through `ComplianceRepository`; the verifier never executes one. That
 * keeps the map reviewable by a compliance person and keeps SQL out of the
 * document that a third party is asked to trust.
 *
 * ── WHY THE PERIOD IS A SENTINEL ────────────────────────────────────────────
 * The map is a constant, but a bundle covers a caller-chosen window. Selectors
 * therefore carry the symbolic strings `$period.from` / `$period.to`; the
 * service replaces them with the requested ISO instants via
 * {@link bindControlPeriod}. A literal date in this file would silently make
 * every future bundle report a past window.
 *
 * ── WHY EVERY CONTROL MUST HAVE EVIDENCE ────────────────────────────────────
 * A control with no selector would render as satisfied by assertion alone.
 * {@link assertControlMapComplete} rejects it, and a test calls that function,
 * so an empty evidence list is a build failure rather than a quiet lie.
 */

/** Changes only when the control list or a requirement changes, never per bundle. */
export const CONTROL_MAP_VERSION = 'compliance-control-map/v1'

/** The placeholder a selector uses until the service binds a real period. */
export const PERIOD_FROM_SENTINEL = '$period.from'
/** The placeholder a selector uses until the service binds a real period. */
export const PERIOD_TO_SENTINEL = '$period.to'

/** The retention scopes migration 0137 defines; mirroring it here keeps a typo a compile error. */
export const RETENTION_SCOPES = [
    'platform_audit',
    'auth_audit',
    'runtime_logs',
] as const

export type RetentionScope = (typeof RETENTION_SCOPES)[number]

export type ControlFramework = 'SOC2' | 'GDPR'

/**
 * One pure descriptor the service can resolve to facts.
 *
 * `audit-count.action` is an exact action label OR a trailing-`*` prefix
 * (`deployment-*`). The prefix form exists because CC7.2 asks for counts by
 * ACTION GROUP; enumerating every current action would make the map stale the
 * first time a new action is added.
 */
export type EvidenceSelector =
    | {
          readonly kind: 'audit-count'
          readonly action?: string
          readonly resourceType?: string
          readonly from: string
          readonly to: string
      }
    | {
          readonly kind: 'audit-chain-verification'
          readonly limit: number
      }
    | {
          readonly kind: 'retention-policy'
          readonly scope: RetentionScope
      }
    | {
          readonly kind: 'retention-runs'
          readonly from: string
          readonly to: string
      }
    | {
          readonly kind: 'legal-holds'
          readonly activeOnly: boolean
      }
    | {
          readonly kind: 'access-review-summary'
          readonly from: string
          readonly to: string
      }
    | {
          readonly kind: 'dsar-summary'
          readonly from: string
          readonly to: string
      }
    | {
          readonly kind: 'export-manifest'
          readonly limit: number
      }

export type EvidenceSelectorKind = EvidenceSelector['kind']

/** Every selector kind, for tests and for the Phase B resolver switch. */
export const EVIDENCE_SELECTOR_KINDS: readonly EvidenceSelectorKind[] = [
    'audit-count',
    'audit-chain-verification',
    'retention-policy',
    'retention-runs',
    'legal-holds',
    'access-review-summary',
    'dsar-summary',
    'export-manifest',
]

export type ControlDefinition = {
    /** A stable public id such as `SOC2-CC6.1`; the bundle reports it verbatim. */
    readonly id: string
    readonly framework: ControlFramework
    /** A short human title for the evidence table. */
    readonly title: string
    /** ONE sentence a reader can check the evidence against. */
    readonly requirement: string
    /** At least one selector; enforced by `assertControlMapComplete`. */
    readonly evidence: readonly EvidenceSelector[]
}

/**
 * The closed control map. Order is presentation order in the bundle.
 *
 * The SOC 2 ids reference the 2017 Trust Services Criteria, common criteria
 * series. The GDPR ids reference the article an operator is answering. Naming
 * both is deliberate: the same underlying evidence (a verified audit chain, a
 * retention policy) answers more than one framework's question, and pretending
 * they were separate evidence sets would double-count the same rows.
 */
const CONTROLS: readonly ControlDefinition[] = [
    {
        id: 'SOC2-CC6.1',
        framework: 'SOC2',
        title: 'Logical access is authorised and reviewed',
        requirement:
            'Access grants and access-review outcomes for the period are recorded, and role/grant counts show who could reach privileged surfaces.',
        evidence: [
            {
                kind: 'access-review-summary',
                from: PERIOD_FROM_SENTINEL,
                to: PERIOD_TO_SENTINEL,
            },
            {
                kind: 'audit-count',
                action: 'organization-member-role-changed',
                from: PERIOD_FROM_SENTINEL,
                to: PERIOD_TO_SENTINEL,
            },
        ],
    },
    {
        id: 'SOC2-CC6.2',
        framework: 'SOC2',
        title: 'Access is removed when roles change',
        requirement:
            'Access removed because a person changed role or left is evidenced by access-review revocations and the audit rows that applied them.',
        evidence: [
            {
                kind: 'access-review-summary',
                from: PERIOD_FROM_SENTINEL,
                to: PERIOD_TO_SENTINEL,
            },
            {
                kind: 'audit-count',
                action: 'access-review-revocations-applied',
                from: PERIOD_FROM_SENTINEL,
                to: PERIOD_TO_SENTINEL,
            },
            {
                kind: 'audit-count',
                action: 'organization-member-removed',
                from: PERIOD_FROM_SENTINEL,
                to: PERIOD_TO_SENTINEL,
            },
        ],
    },
    {
        id: 'SOC2-CC7.2',
        framework: 'SOC2',
        title: 'Monitoring covers privileged activity',
        requirement:
            'Audit events are present for the period by action group, and the hash chain that makes them tamper-evident verifies.',
        evidence: [
            {
                kind: 'audit-count',
                from: PERIOD_FROM_SENTINEL,
                to: PERIOD_TO_SENTINEL,
            },
            {
                kind: 'audit-count',
                action: 'deployment-*',
                from: PERIOD_FROM_SENTINEL,
                to: PERIOD_TO_SENTINEL,
            },
            {
                kind: 'audit-count',
                action: 'service-*',
                from: PERIOD_FROM_SENTINEL,
                to: PERIOD_TO_SENTINEL,
            },
            {
                kind: 'audit-chain-verification',
                limit: 500,
            },
        ],
    },
    {
        id: 'SOC2-CC7.3',
        framework: 'SOC2',
        title: 'Security events are evaluated',
        requirement:
            'Denials, refused erasures and active legal holds are counted so a reviewer can see what the platform refused and what evidence it froze.',
        evidence: [
            {
                kind: 'dsar-summary',
                from: PERIOD_FROM_SENTINEL,
                to: PERIOD_TO_SENTINEL,
            },
            {
                kind: 'audit-count',
                action: 'access-denied',
                from: PERIOD_FROM_SENTINEL,
                to: PERIOD_TO_SENTINEL,
            },
            {
                kind: 'audit-count',
                action: 'dsar-erasure-refused',
                from: PERIOD_FROM_SENTINEL,
                to: PERIOD_TO_SENTINEL,
            },
            {
                kind: 'legal-holds',
                activeOnly: true,
            },
        ],
    },
    {
        id: 'SOC2-CC8.1',
        framework: 'SOC2',
        title: 'Changes are authorised and traceable',
        requirement:
            'Platform mutations in the period are counted and the audit exporter can emit a bounded, chain-anchored manifest of them.',
        evidence: [
            {
                kind: 'audit-count',
                from: PERIOD_FROM_SENTINEL,
                to: PERIOD_TO_SENTINEL,
            },
            {
                kind: 'export-manifest',
                limit: 1000,
            },
        ],
    },
    {
        id: 'GDPR-Art.5',
        framework: 'GDPR',
        title: 'Storage limitation is configured and enforced',
        requirement:
            'Each stored trail has a retention policy and the enforcement ledger shows whether runs in the period succeeded or failed.',
        evidence: [
            {
                kind: 'retention-policy',
                scope: 'platform_audit',
            },
            {
                kind: 'retention-policy',
                scope: 'auth_audit',
            },
            {
                kind: 'retention-policy',
                scope: 'runtime_logs',
            },
            {
                kind: 'retention-runs',
                from: PERIOD_FROM_SENTINEL,
                to: PERIOD_TO_SENTINEL,
            },
        ],
    },
    {
        id: 'GDPR-Art.30',
        framework: 'GDPR',
        title: 'Records of processing activity',
        requirement:
            'The platform audit retention policy and the volume of audit rows describe the processing record the controller relies on.',
        evidence: [
            {
                kind: 'retention-policy',
                scope: 'platform_audit',
            },
            {
                kind: 'audit-count',
                from: PERIOD_FROM_SENTINEL,
                to: PERIOD_TO_SENTINEL,
            },
        ],
    },
    {
        id: 'GDPR-Art.32',
        framework: 'GDPR',
        title: 'Security of processing',
        requirement:
            'The audit chain verifies and the exporter produces a manifest, which is the integrity evidence for the stored trail.',
        evidence: [
            {
                kind: 'audit-chain-verification',
                limit: 500,
            },
            {
                kind: 'export-manifest',
                limit: 1000,
            },
        ],
    },
    {
        id: 'GDPR-Art.17',
        framework: 'GDPR',
        title: 'Erasure requests are decided and recorded',
        requirement:
            'DSAR erasure outcomes and refusals are counted so every request has a recorded decision, whether data was erased or retention was refused.',
        evidence: [
            {
                kind: 'dsar-summary',
                from: PERIOD_FROM_SENTINEL,
                to: PERIOD_TO_SENTINEL,
            },
            {
                kind: 'audit-count',
                action: 'dsar-erasure-completed',
                from: PERIOD_FROM_SENTINEL,
                to: PERIOD_TO_SENTINEL,
            },
            {
                kind: 'audit-count',
                action: 'dsar-erasure-refused',
                from: PERIOD_FROM_SENTINEL,
                to: PERIOD_TO_SENTINEL,
            },
        ],
    },
]

/** The closed map, in bundle order. The array is readonly; callers must not mutate it. */
export function controlsForBundle(): readonly ControlDefinition[] {
    return CONTROLS
}

/**
 * Replace the period sentinels with real ISO instants.
 *
 * A selector that carries a literal date keeps it: the map has no such selector
 * today, but a future control pinned to a fixed audit window (for example a
 * certification cut-over) must not be rewritten by a bundle request.
 */
export function bindControlPeriod(
    control: ControlDefinition,
    from: string,
    to: string
): ControlDefinition {
    return {
        ...control,
        evidence: control.evidence.map((selector): EvidenceSelector => {
            switch (selector.kind) {
                case 'audit-count':
                case 'retention-runs':
                case 'access-review-summary':
                case 'dsar-summary':
                    return {
                        ...selector,
                        from:
                            selector.from === PERIOD_FROM_SENTINEL
                                ? from
                                : selector.from,
                        to:
                            selector.to === PERIOD_TO_SENTINEL
                                ? to
                                : selector.to,
                    }
                case 'audit-chain-verification':
                case 'retention-policy':
                case 'legal-holds':
                case 'export-manifest':
                    return selector
                default: {
                    const unreachable: never = selector
                    return unreachable
                }
            }
        }),
    }
}

/** True when the runtime value is one of the closed selector shapes. */
export function isEvidenceSelector(value: unknown): value is EvidenceSelector {
    if (value === null || typeof value !== 'object') return false
    const selector = value as Record<string, unknown>
    switch (selector.kind) {
        case 'audit-count':
            return (
                typeof selector.from === 'string' &&
                typeof selector.to === 'string' &&
                (selector.action === undefined ||
                    typeof selector.action === 'string') &&
                (selector.resourceType === undefined ||
                    typeof selector.resourceType === 'string')
            )
        case 'audit-chain-verification':
            return typeof selector.limit === 'number'
        case 'retention-policy':
            return RETENTION_SCOPES.includes(selector.scope as RetentionScope)
        case 'retention-runs':
            return (
                typeof selector.from === 'string' &&
                typeof selector.to === 'string'
            )
        case 'legal-holds':
            return typeof selector.activeOnly === 'boolean'
        case 'access-review-summary':
            return (
                typeof selector.from === 'string' &&
                typeof selector.to === 'string'
            )
        case 'dsar-summary':
            return (
                typeof selector.from === 'string' &&
                typeof selector.to === 'string'
            )
        case 'export-manifest':
            return typeof selector.limit === 'number'
        default:
            return false
    }
}

/**
 * Build-time guard: a malformed map must fail before it can produce a bundle.
 *
 * Accumulates every problem instead of throwing on the first, because a
 * reviewer fixing the map wants the whole list. The test in
 * `compliance.evidence.spec.ts` calls this with no arguments, so an empty
 * evidence list or a duplicate id cannot reach production.
 */
export function assertControlMapComplete(
    controls: readonly ControlDefinition[] = CONTROLS
): void {
    const problems: string[] = []
    if (controls.length === 0) {
        problems.push('the control map is empty')
    }
    const seen = new Set<string>()
    for (const control of controls) {
        if (control.id.trim() === '') problems.push('a control has no id')
        if (seen.has(control.id)) {
            problems.push(`duplicate control id ${control.id}`)
        }
        seen.add(control.id)
        const framework: string = control.framework
        if (framework !== 'SOC2' && framework !== 'GDPR') {
            problems.push(`${control.id} has an unknown framework`)
        }
        if (control.title.trim() === '') {
            problems.push(`${control.id} has no title`)
        }
        if (
            control.requirement.trim() === '' ||
            !/[.!?]$/.test(control.requirement.trim())
        ) {
            problems.push(`${control.id} needs a one-sentence requirement`)
        }
        if (control.evidence.length === 0) {
            problems.push(`${control.id} has no evidence selector`)
        }
        for (const selector of control.evidence) {
            if (!isEvidenceSelector(selector)) {
                problems.push(`${control.id} has a malformed selector`)
                continue
            }
            if (
                selector.kind === 'audit-chain-verification' ||
                selector.kind === 'export-manifest'
            ) {
                if (
                    !Number.isInteger(selector.limit) ||
                    selector.limit < 1 ||
                    selector.limit > 10_000
                ) {
                    problems.push(
                        `${control.id} has a selector limit outside 1..10000`
                    )
                }
            }
            if (
                'from' in selector &&
                (selector.from.trim() === '' || selector.to.trim() === '')
            ) {
                problems.push(`${control.id} has an empty period`)
            }
        }
    }
    if (problems.length > 0) {
        throw new Error(`Control map is incomplete: ${problems.join('; ')}`)
    }
}
