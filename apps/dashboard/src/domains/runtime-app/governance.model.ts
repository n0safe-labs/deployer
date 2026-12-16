import type {
    RuntimeGovernanceAuditCheckpoint,
    RuntimeGovernanceAuditExport,
    RuntimeGovernanceAuditRetentionPolicy,
    RuntimeGovernanceAuditRetentionStats,
    RuntimeGovernanceAuditVerification,
    RuntimeGovernanceQuotaEffective,
    RuntimeGovernanceQuotaLimits,
    RuntimeGovernanceQuotaPolicy,
    RuntimeGovernanceQuotaScopeKind,
} from '@deployer/bff-contracts'

/**
 * Pure view/validation model for the runtime governance control plane.
 *
 * Validation mirrors the server contract bounds exactly; refusal states are
 * explicit and never render a failed/unavailable read as healthy or zero.
 */

export const RUNTIME_GOVERNANCE_QUOTA_BOUNDS = {
    requestWindowMs: { min: 1, max: 86_400_000 },
    requestMax: { min: 1, max: 100_000 },
    mutationWindowMs: { min: 1, max: 86_400_000 },
    mutationMax: { min: 1, max: 100_000 },
    maxConcurrency: { min: 1, max: 100_000 },
    maxStreams: { min: 1, max: 100_000 },
    leaseRetryAfterMs: { min: 0, max: 300_000 },
} as const

export const RUNTIME_GOVERNANCE_QUOTA_DEFAULTS: RuntimeGovernanceQuotaLimits = {
    requestWindowMs: 60_000,
    requestMax: 120,
    mutationWindowMs: 60_000,
    mutationMax: 30,
    maxConcurrency: 8,
    maxStreams: 2,
    leaseRetryAfterMs: 1_000,
}

export const RUNTIME_GOVERNANCE_SCOPE_OPTIONS: readonly {
    readonly value: RuntimeGovernanceQuotaScopeKind
    readonly label: string
    readonly targetField:
        'projectId' | 'environmentId' | 'serviceId' | 'workloadId' | null
}[] = [
    {
        value: 'organization',
        label: 'Organization',
        targetField: null,
    },
    {
        value: 'project',
        label: 'Project',
        targetField: 'projectId',
    },
    {
        value: 'environment',
        label: 'Environment',
        targetField: 'environmentId',
    },
    {
        value: 'service',
        label: 'Service',
        targetField: 'serviceId',
    },
    {
        value: 'workload',
        label: 'Workload',
        targetField: 'workloadId',
    },
]

export type QuotaLimitField = keyof typeof RUNTIME_GOVERNANCE_QUOTA_BOUNDS

export type RuntimeGovernanceQuotaDraft = {
    readonly scopeKind: RuntimeGovernanceQuotaScopeKind
    readonly projectId: string
    readonly environmentId: string
    readonly serviceId: string
    readonly workloadId: string
    readonly requestWindowMs: string
    readonly requestMax: string
    readonly mutationWindowMs: string
    readonly mutationMax: string
    readonly maxConcurrency: string
    readonly maxStreams: string
    readonly leaseRetryAfterMs: string
    readonly enabled: boolean
    readonly revision: number | null
}

export type QuotaDraftIssue = {
    readonly field: string
    readonly message: string
}

export function createQuotaDraftDefaults(
    scopeKind: RuntimeGovernanceQuotaScopeKind = 'organization'
): RuntimeGovernanceQuotaDraft {
    return {
        scopeKind,
        projectId: '',
        environmentId: '',
        serviceId: '',
        workloadId: '',
        requestWindowMs: String(
            RUNTIME_GOVERNANCE_QUOTA_DEFAULTS.requestWindowMs
        ),
        requestMax: String(RUNTIME_GOVERNANCE_QUOTA_DEFAULTS.requestMax),
        mutationWindowMs: String(
            RUNTIME_GOVERNANCE_QUOTA_DEFAULTS.mutationWindowMs
        ),
        mutationMax: String(RUNTIME_GOVERNANCE_QUOTA_DEFAULTS.mutationMax),
        maxConcurrency: String(
            RUNTIME_GOVERNANCE_QUOTA_DEFAULTS.maxConcurrency
        ),
        maxStreams: String(RUNTIME_GOVERNANCE_QUOTA_DEFAULTS.maxStreams),
        leaseRetryAfterMs: String(
            RUNTIME_GOVERNANCE_QUOTA_DEFAULTS.leaseRetryAfterMs
        ),
        enabled: true,
        revision: null,
    }
}

export function quotaDraftFromPolicy(
    policy: RuntimeGovernanceQuotaPolicy
): RuntimeGovernanceQuotaDraft {
    return {
        scopeKind: policy.scopeKind,
        projectId: policy.projectId ?? '',
        environmentId: policy.environmentId ?? '',
        serviceId: policy.serviceId ?? '',
        workloadId: policy.workloadId ?? '',
        requestWindowMs: String(policy.limits.requestWindowMs),
        requestMax: String(policy.limits.requestMax),
        mutationWindowMs: String(policy.limits.mutationWindowMs),
        mutationMax: String(policy.limits.mutationMax),
        maxConcurrency: String(policy.limits.maxConcurrency),
        maxStreams: String(policy.limits.maxStreams),
        leaseRetryAfterMs: String(policy.limits.leaseRetryAfterMs),
        enabled: policy.enabled,
        revision: policy.revision,
    }
}

function parseBoundedInteger(
    raw: string,
    field: QuotaLimitField
):
    | { readonly ok: true; readonly value: number }
    | { readonly ok: false; readonly message: string } {
    const trimmed = raw.trim()
    if (!/^-?\d+$/.test(trimmed)) {
        return { ok: false, message: `${field} must be a whole number.` }
    }
    const value = Number(trimmed)
    const bounds = RUNTIME_GOVERNANCE_QUOTA_BOUNDS[field]
    if (
        !Number.isSafeInteger(value) ||
        value < bounds.min ||
        value > bounds.max
    ) {
        return {
            ok: false,
            message: `${field} must be between ${String(bounds.min)} and ${String(bounds.max)}.`,
        }
    }
    return { ok: true, value }
}

export function validateQuotaDraft(
    draft: RuntimeGovernanceQuotaDraft
): QuotaDraftIssue[] {
    const issues: QuotaDraftIssue[] = []
    const targets = {
        projectId: draft.projectId.trim(),
        environmentId: draft.environmentId.trim(),
        serviceId: draft.serviceId.trim(),
        workloadId: draft.workloadId.trim(),
    }
    const expectedTarget =
        RUNTIME_GOVERNANCE_SCOPE_OPTIONS.find(
            (option) => option.value === draft.scopeKind
        )?.targetField ?? null
    for (const [field, value] of Object.entries(targets)) {
        if (field === expectedTarget) {
            if (value === '') {
                issues.push({
                    field,
                    message: `A ${draft.scopeKind} quota policy needs its ${field}.`,
                })
            }
        } else if (value !== '') {
            issues.push({
                field,
                message: `A ${draft.scopeKind} quota policy must not name another target.`,
            })
        }
    }
    for (const field of Object.keys(
        RUNTIME_GOVERNANCE_QUOTA_BOUNDS
    ) as QuotaLimitField[]) {
        const parsed = parseBoundedInteger(draft[field], field)
        if (!parsed.ok) {
            issues.push({ field, message: parsed.message })
        }
    }
    return issues
}

export function quotaDraftToLimits(
    draft: RuntimeGovernanceQuotaDraft
): RuntimeGovernanceQuotaLimits | null {
    if (validateQuotaDraft(draft).length > 0) return null
    const read = (field: QuotaLimitField): number => {
        const parsed = parseBoundedInteger(draft[field], field)
        if (!parsed.ok) throw new Error(parsed.message)
        return parsed.value
    }
    return {
        requestWindowMs: read('requestWindowMs'),
        requestMax: read('requestMax'),
        mutationWindowMs: read('mutationWindowMs'),
        mutationMax: read('mutationMax'),
        maxConcurrency: read('maxConcurrency'),
        maxStreams: read('maxStreams'),
        leaseRetryAfterMs: read('leaseRetryAfterMs'),
    }
}

export function quotaPolicySummary(
    policy: RuntimeGovernanceQuotaPolicy
): string {
    const limit = policy.limits
    return `${limit.requestMax} req/${String(limit.requestWindowMs)}ms · ${limit.mutationMax} mut/${String(limit.mutationWindowMs)}ms · ${String(limit.maxConcurrency)} concurrent · ${String(limit.maxStreams)} streams${policy.enabled ? '' : ' · disabled'}`
}

export function quotaScopeLabel(
    policy: Pick<
        RuntimeGovernanceQuotaPolicy,
        | 'scopeKind'
        | 'scopeRef'
        | 'projectId'
        | 'environmentId'
        | 'serviceId'
        | 'workloadId'
    >
): string {
    switch (policy.scopeKind) {
        case 'organization':
            return 'Organization'
        case 'project':
            return `Project ${policy.projectId ?? policy.scopeRef}`
        case 'environment':
            return `Environment ${policy.environmentId ?? policy.scopeRef}`
        case 'service':
            return `Service ${policy.serviceId ?? policy.scopeRef}`
        case 'workload':
            return `Workload ${policy.workloadId ?? policy.scopeRef}`
    }
}

export type EffectiveQuotaPolicyView = {
    readonly source: 'policy' | 'default'
    readonly sourceLabel: string
    readonly revisionLabel: string
    readonly summary: string
}

export function describeEffectiveQuotaPolicy(
    effective: RuntimeGovernanceQuotaEffective
): EffectiveQuotaPolicyView {
    if (effective.source === 'default' || effective.policyId === null) {
        return {
            source: 'default',
            sourceLabel: 'Runtime defaults (no matching policy)',
            revisionLabel: 'No policy revision',
            summary: quotaLimitsSummary(effective.config),
        }
    }
    return {
        source: 'policy',
        sourceLabel:
            `Policy ${effective.scopeKind ?? 'unknown'} ${effective.scopeRef ?? ''}`.trim(),
        revisionLabel:
            effective.revision === null
                ? 'Revision unknown'
                : `Revision ${String(effective.revision)}`,
        summary: quotaLimitsSummary(effective.config),
    }
}

export function quotaLimitsSummary(
    limits: RuntimeGovernanceQuotaLimits
): string {
    return `${limits.requestMax} requests / ${String(limits.requestWindowMs)} ms · ${limits.mutationMax} mutations / ${String(limits.mutationWindowMs)} ms · ${String(limits.maxConcurrency)} concurrent · ${String(limits.maxStreams)} streams · retry ${String(limits.leaseRetryAfterMs)} ms`
}

export const RUNTIME_GOVERNANCE_BROKEN_REASON_LABELS: Readonly<
    Record<string, string>
> = {
    'seq-gap': 'Sequence gap — an event is missing',
    'prev-link': 'Previous-hash link is broken',
    'hash-mismatch': 'Event fields no longer match their hash',
    'checkpoint-digest': 'Checkpoint digest does not match its fields',
    'checkpoint-head': 'Checkpoint head is missing or mismatched',
    'checkpoint-order': 'Checkpoints are out of order',
    'anchor-missing': 'Pruned prefix has no anchoring checkpoint',
    'anchor-mismatch':
        'First retained event does not match its anchor checkpoint',
}

export type AuditVerificationView = {
    readonly healthy: boolean
    readonly title: string
    readonly detail: string
    readonly firstBroken: string | null
}

export function describeAuditVerification(
    verification: RuntimeGovernanceAuditVerification
): AuditVerificationView {
    if (verification.ok) {
        return {
            healthy: true,
            title: 'Audit chain verified',
            detail: `${String(verification.checked)} events checked · head seq ${String(verification.headSeq)} · node ${verification.nodeId}`,
            firstBroken: null,
        }
    }
    const broken = verification.firstBroken
    return {
        healthy: false,
        title: 'Audit chain verification failed',
        detail: broken
            ? `First broken at seq ${String(broken.seq)}: ${RUNTIME_GOVERNANCE_BROKEN_REASON_LABELS[broken.reason] ?? broken.reason}.`
            : 'The audit chain did not verify.',
        firstBroken: broken
            ? `seq ${String(broken.seq)} · ${broken.reason}`
            : 'unknown',
    }
}

export type CheckpointRowView = {
    readonly key: string
    readonly heading: string
    readonly detail: string
}

export function checkpointRows(
    checkpoints: readonly RuntimeGovernanceAuditCheckpoint[]
): CheckpointRowView[] {
    return [...checkpoints]
        .sort(
            (left, right) =>
                right.headSeq - left.headSeq ||
                right.checkpointId - left.checkpointId
        )
        .map((checkpoint) => ({
            key: String(checkpoint.checkpointId),
            heading: `Checkpoint #${String(checkpoint.checkpointId)} · head seq ${String(checkpoint.headSeq)}`,
            detail: `digest ${checkpoint.digest.slice(0, 12)}… · created ${checkpoint.createdAt} · mirrored ${checkpoint.mirroredAt}${checkpoint.actor === null ? '' : ` · by ${checkpoint.actor}`}`,
        }))
}

export type RetentionPolicyPreview = {
    readonly configured: boolean
    readonly active: boolean
    readonly limitsSummary: string
    readonly exceedsLimit: boolean | null
    readonly note: string
}

export function formatByteCount(bytes: number): string {
    if (bytes < 1024) return `${String(bytes)} B`
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KiB`
    return `${(bytes / (1024 * 1024)).toFixed(1)} MiB`
}

export function retentionPolicyPreview(
    policy: RuntimeGovernanceAuditRetentionPolicy | null,
    stats: RuntimeGovernanceAuditRetentionStats,
    now: Date = new Date()
): RetentionPolicyPreview {
    if (policy === null) {
        return {
            configured: false,
            active: false,
            limitsSummary: 'No retention policy configured',
            exceedsLimit: null,
            note: 'Retention never runs without an enabled policy; audit events are kept.',
        }
    }
    const limits: string[] = []
    let exceeds = false
    if (policy.maxEvents !== null) {
        limits.push(`keep ≤ ${String(policy.maxEvents)} events`)
        if (stats.eventCount > policy.maxEvents) exceeds = true
    }
    if (policy.maxBytes !== null) {
        limits.push(`keep ≤ ${formatByteCount(policy.maxBytes)}`)
        if (stats.bytes > policy.maxBytes) exceeds = true
    }
    if (policy.maxAgeMs !== null) {
        limits.push(`max age ${String(policy.maxAgeMs)} ms`)
        if (
            stats.oldestOccurredAt !== null &&
            Date.parse(stats.oldestOccurredAt) < now.getTime() - policy.maxAgeMs
        ) {
            exceeds = true
        }
    }
    return {
        configured: true,
        active: policy.enabled,
        limitsSummary: limits.join(' · '),
        exceedsLimit: policy.enabled ? exceeds : null,
        note: 'The node prunes only up to a verified checkpoint anchor; unanchored events are never deleted.',
    }
}

export type AuditExportSummary = {
    readonly exportId: string
    readonly rangeLabel: string
    readonly countLabel: string
    readonly hashLabel: string
    readonly createdAt: string
    readonly downloadHint: string
}

export function describeAuditExport(
    exported: RuntimeGovernanceAuditExport
): AuditExportSummary {
    const range =
        exported.firstSeq === null || exported.lastSeq === null
            ? 'no events'
            : `seq ${String(exported.firstSeq)}–${String(exported.lastSeq)}`
    return {
        exportId: exported.exportId,
        rangeLabel: range,
        countLabel: `${String(exported.eventCount)} events · node ${exported.nodeId}`,
        hashLabel: `sha256 ${exported.contentHash.slice(0, 16)}…`,
        createdAt: exported.createdAt,
        downloadHint:
            'Ordered JSONL by seq with no trailing newline; verify the content hash before trusting the download.',
    }
}

export type GovernanceFailureView = {
    readonly kind:
        | 'unavailable'
        | 'precondition'
        | 'forbidden'
        | 'unauthorized'
        | 'not_found'
        | 'conflict'
        | 'validation'
        | 'unknown'
    readonly title: string
    readonly detail: string
    readonly dependency: string | null
    readonly manualPath: string | null
}

export function describeGovernanceFailure(input: {
    readonly code?: string | undefined
    readonly message?: string | undefined
    readonly data?: Record<string, unknown> | undefined
}): GovernanceFailureView {
    const data = input.data ?? {}
    const dependency =
        typeof data.dependency === 'string' ? data.dependency : null
    const manualPath =
        typeof data.manualPath === 'string' ? data.manualPath : null
    const reason = typeof data.reason === 'string' ? data.reason : null
    const detail = [reason, manualPath ?? input.message]
        .filter(
            (part): part is string => typeof part === 'string' && part !== ''
        )
        .join(' · ')
    switch (input.code) {
        case 'RUNTIME_GOVERNANCE_DEPENDENCY_UNAVAILABLE':
            return {
                kind: 'unavailable',
                title: dependency
                    ? `Unavailable: ${dependency}`
                    : 'Runtime governance dependency unavailable',
                detail: detail || 'The dependency did not answer.',
                dependency,
                manualPath,
            }
        case 'RUNTIME_GOVERNANCE_PRECONDITION_FAILED':
            return {
                kind: 'precondition',
                title: 'Precondition failed',
                detail:
                    detail ||
                    'The requested governance action is not allowed right now.',
                dependency,
                manualPath,
            }
        case 'FORBIDDEN':
            return {
                kind: 'forbidden',
                title: 'Platform administrator role required',
                detail:
                    input.message ??
                    'You do not have permission for this action.',
                dependency: null,
                manualPath: null,
            }
        case 'UNAUTHORIZED':
            return {
                kind: 'unauthorized',
                title: 'Sign in required',
                detail: input.message ?? 'Authentication required.',
                dependency: null,
                manualPath: null,
            }
        case 'NOT_FOUND':
            return {
                kind: 'not_found',
                title: 'Not found in this organization',
                detail:
                    input.message ?? 'The governance resource does not exist.',
                dependency: null,
                manualPath: null,
            }
        case 'CONFLICT':
            return {
                kind: 'conflict',
                title: 'Changed elsewhere',
                detail:
                    input.message ??
                    'Reload the latest revision and apply your edit again.',
                dependency: null,
                manualPath: null,
            }
        case 'BAD_REQUEST':
            return {
                kind: 'validation',
                title: 'Invalid governance input',
                detail: input.message ?? 'Check the form values and try again.',
                dependency: null,
                manualPath: null,
            }
        default:
            return {
                kind: 'unknown',
                title: 'Governance request failed',
                detail:
                    input.message ?? 'An unexpected governance error occurred.',
                dependency,
                manualPath,
            }
    }
}
