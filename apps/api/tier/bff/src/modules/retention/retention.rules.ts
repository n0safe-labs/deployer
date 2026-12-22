/**
 * Pure rules for runtime-log retention.
 *
 * ── SCOPE ───────────────────────────────────────────────────────────────────
 * A scope is organization + optional project + optional service (app). The
 * deterministic key is `${org}|${project ?? ''}|${service ?? ''}`. Precedence is
 * specificity first: service(+project) > project > organization; ties sort by
 * scopeKey. Selecting the highest-precedence matching row is the only allowed
 * resolution — a disabled or invalid narrower row parks deletion instead of
 * silently falling through to a broader policy.
 *
 * ── VALIDATION ──────────────────────────────────────────────────────────────
 * Limits are positive safe integers. Days are bounded to 1..3650; byte/entry
 * caps are bounded to the safe-integer ceiling. At least one limit is required.
 * Stored rows are re-validated before enforcement: a row the database CHECK
 * should have rejected still fails closed rather than deleting on bad input.
 */

export const RUNTIME_LOG_RETENTION_MIN_DAYS = 1
export const RUNTIME_LOG_RETENTION_MAX_DAYS = 3_650
export const RUNTIME_LOG_RETENTION_MAX_LIMIT = Number.MAX_SAFE_INTEGER
export const RUNTIME_LOG_RETENTION_DEFAULT_BATCH_SIZE = 500
export const RUNTIME_LOG_RETENTION_MAX_BATCH_SIZE = 5_000
export const RUNTIME_LOG_RETENTION_DEFAULT_MAX_BATCHES = 20
export const RUNTIME_LOG_RETENTION_MAX_MAX_BATCHES = 100
export const RUNTIME_LOG_RETENTION_LEASE_MS = 5 * 60_000
export const RUNTIME_LOG_RETENTION_SCHEDULED_POLICY_LIMIT = 100
export const RUNTIME_LOG_ARCHIVE_DEPENDENCY = 'runtime-log-archive-sink'
export const RUNTIME_LOG_ARCHIVE_MANUAL_PATH =
    'Set RUNTIME_LOG_ARCHIVE_DIR to a writable directory and rerun enforcement, or disable archiveBeforeDelete on the policy.'

const DAY_MS = 86_400_000
const UUID_PATTERN =
    /^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$/

export type RetentionScope = {
    readonly organizationId: string
    readonly projectId: string | null
    readonly serviceId: string | null
}

export type RuntimeLogRowScope = {
    readonly organizationId: string | null
    readonly projectId: string | null
    readonly serviceId: string | null
    readonly occurredAt: Date
}

export type StoredRetentionPolicy = RetentionScope & {
    readonly id: string
    readonly scopeKey: string
    readonly name?: string | null
    readonly enabled: boolean
    readonly retentionDays: number | null
    readonly maxBytes: number | null
    readonly maxEntries: number | null
    readonly archiveBeforeDelete: boolean
}

export type RetentionPolicyInputLike = {
    readonly projectId?: string | null | undefined
    readonly serviceId?: string | null | undefined
    readonly name?: string | undefined
    readonly enabled?: boolean | undefined
    readonly retentionDays?: number | null | undefined
    readonly maxBytes?: number | null | undefined
    readonly maxEntries?: number | null | undefined
    readonly archiveBeforeDelete?: boolean | undefined
}

export type NormalizedRetentionPolicy = {
    readonly projectId: string | null
    readonly serviceId: string | null
    readonly name: string
    readonly enabled: boolean
    readonly retentionDays: number | null
    readonly maxBytes: number | null
    readonly maxEntries: number | null
    readonly archiveBeforeDelete: boolean
}

export type RetentionValidationResult =
    | { readonly ok: true; readonly value: NormalizedRetentionPolicy }
    | { readonly ok: false; readonly error: string }

export type StoredPolicyInspection =
    | {
          readonly kind: 'invalid'
          readonly policy: StoredRetentionPolicy
          readonly error: string
      }
    | { readonly kind: 'disabled'; readonly policy: StoredRetentionPolicy }
    | {
          readonly kind: 'active'
          readonly policy: StoredRetentionPolicy
          readonly retentionDays: number | null
          readonly maxBytes: number | null
          readonly maxEntries: number | null
          readonly archiveBeforeDelete: boolean
      }

export type ScopeExclusion =
    | { readonly kind: 'project'; readonly projectId: string }
    | {
          readonly kind: 'service'
          readonly serviceId: string
          readonly projectId: string | null
      }

export type EffectivePolicyResolution =
    | { readonly kind: 'none' }
    | {
          readonly kind: 'disabled'
          readonly policy: StoredRetentionPolicy
      }
    | {
          readonly kind: 'invalid'
          readonly policy: StoredRetentionPolicy
          readonly error: string
      }
    | {
          readonly kind: 'active'
          readonly policy: StoredRetentionPolicy
          readonly retentionDays: number | null
          readonly maxBytes: number | null
          readonly maxEntries: number | null
          readonly archiveBeforeDelete: boolean
      }

export function retentionScopeKey(scope: RetentionScope): string {
    return `${scope.organizationId}|${scope.projectId ?? ''}|${scope.serviceId ?? ''}`
}

export function retentionScopeOfPolicy(
    policy: Pick<
        StoredRetentionPolicy,
        'organizationId' | 'projectId' | 'serviceId'
    >
): RetentionScope {
    return {
        organizationId: policy.organizationId,
        projectId: policy.projectId,
        serviceId: policy.serviceId,
    }
}

function validUuidOrNull(
    value: string | null | undefined,
    field: string
): string | null | { readonly error: string } {
    if (value === null || value === undefined) return null
    if (typeof value !== 'string' || !UUID_PATTERN.test(value)) {
        return { error: `${field} must be a UUID or null.` }
    }
    return value
}

function validLimit(
    value: number | null | undefined,
    field: string,
    max: number
):
    | { readonly ok: true; readonly value: number | null }
    | { readonly ok: false; readonly error: string } {
    if (value === null || value === undefined) {
        return { ok: true, value: null }
    }
    if (!Number.isSafeInteger(value)) {
        return { ok: false, error: `${field} must be a safe integer.` }
    }
    if (value < 1) {
        return { ok: false, error: `${field} must be at least 1.` }
    }
    if (value > max) {
        return { ok: false, error: `${field} must be at most ${String(max)}.` }
    }
    return { ok: true, value }
}

export function validateRetentionPolicyInput(
    input: RetentionPolicyInputLike
): RetentionValidationResult {
    const projectId = validUuidOrNull(input.projectId, 'projectId')
    if (projectId !== null && typeof projectId === 'object')
        return { ok: false, error: projectId.error }
    const serviceId = validUuidOrNull(input.serviceId, 'serviceId')
    if (serviceId !== null && typeof serviceId === 'object')
        return { ok: false, error: serviceId.error }

    const name = typeof input.name === 'string' ? input.name.trim() : ''
    if (name.length > 200) {
        return { ok: false, error: 'name must be at most 200 characters.' }
    }
    if (input.enabled !== undefined && typeof input.enabled !== 'boolean') {
        return { ok: false, error: 'enabled must be a boolean.' }
    }
    if (
        input.archiveBeforeDelete !== undefined &&
        typeof input.archiveBeforeDelete !== 'boolean'
    ) {
        return { ok: false, error: 'archiveBeforeDelete must be a boolean.' }
    }

    const days = validLimit(
        input.retentionDays,
        'retentionDays',
        RUNTIME_LOG_RETENTION_MAX_DAYS
    )
    if (!days.ok) return { ok: false, error: days.error }
    if (
        input.retentionDays !== null &&
        input.retentionDays !== undefined &&
        input.retentionDays < RUNTIME_LOG_RETENTION_MIN_DAYS
    ) {
        return {
            ok: false,
            error: `retentionDays must be at least ${String(RUNTIME_LOG_RETENTION_MIN_DAYS)}.`,
        }
    }
    const maxBytes = validLimit(
        input.maxBytes,
        'maxBytes',
        RUNTIME_LOG_RETENTION_MAX_LIMIT
    )
    if (!maxBytes.ok) return { ok: false, error: maxBytes.error }
    const maxEntries = validLimit(
        input.maxEntries,
        'maxEntries',
        RUNTIME_LOG_RETENTION_MAX_LIMIT
    )
    if (!maxEntries.ok) return { ok: false, error: maxEntries.error }

    if (
        days.value === null &&
        maxBytes.value === null &&
        maxEntries.value === null
    ) {
        return {
            ok: false,
            error: 'At least one retention limit (retentionDays, maxBytes or maxEntries) is required.',
        }
    }

    return {
        ok: true,
        value: {
            projectId,
            serviceId,
            name,
            enabled: input.enabled ?? true,
            retentionDays: days.value,
            maxBytes: maxBytes.value,
            maxEntries: maxEntries.value,
            archiveBeforeDelete: input.archiveBeforeDelete ?? false,
        },
    }
}

export function inspectStoredPolicy(
    policy: StoredRetentionPolicy
): StoredPolicyInspection {
    const scope = retentionScopeOfPolicy(policy)
    if (
        typeof scope.organizationId !== 'string' ||
        scope.organizationId.trim() === ''
    ) {
        return {
            kind: 'invalid',
            policy,
            error: 'retention policy organization_id is empty.',
        }
    }
    const expectedKey = retentionScopeKey({
        organizationId: scope.organizationId,
        projectId: scope.projectId,
        serviceId: scope.serviceId,
    })
    if (policy.scopeKey !== expectedKey) {
        return {
            kind: 'invalid',
            policy,
            error: 'retention policy scope_key does not match its scope columns.',
        }
    }
    if (
        (policy.projectId !== null && !UUID_PATTERN.test(policy.projectId)) ||
        (policy.serviceId !== null && !UUID_PATTERN.test(policy.serviceId))
    ) {
        return {
            kind: 'invalid',
            policy,
            error: 'retention policy scope ids must be UUIDs.',
        }
    }
    const days = validLimit(
        policy.retentionDays,
        'retentionDays',
        RUNTIME_LOG_RETENTION_MAX_DAYS
    )
    if (!days.ok) return { kind: 'invalid', policy, error: days.error }
    if (
        policy.retentionDays !== null &&
        policy.retentionDays < RUNTIME_LOG_RETENTION_MIN_DAYS
    ) {
        return {
            kind: 'invalid',
            policy,
            error: `retentionDays must be at least ${String(RUNTIME_LOG_RETENTION_MIN_DAYS)}.`,
        }
    }
    const maxBytes = validLimit(
        policy.maxBytes,
        'maxBytes',
        RUNTIME_LOG_RETENTION_MAX_LIMIT
    )
    if (!maxBytes.ok) return { kind: 'invalid', policy, error: maxBytes.error }
    const maxEntries = validLimit(
        policy.maxEntries,
        'maxEntries',
        RUNTIME_LOG_RETENTION_MAX_LIMIT
    )
    if (!maxEntries.ok)
        return { kind: 'invalid', policy, error: maxEntries.error }
    if (
        days.value === null &&
        maxBytes.value === null &&
        maxEntries.value === null
    ) {
        return {
            kind: 'invalid',
            policy,
            error: 'At least one retention limit is required.',
        }
    }
    if (typeof policy.archiveBeforeDelete !== 'boolean') {
        return {
            kind: 'invalid',
            policy,
            error: 'archiveBeforeDelete must be a boolean.',
        }
    }
    if (!policy.enabled) {
        return { kind: 'disabled', policy }
    }
    return {
        kind: 'active',
        policy,
        retentionDays: days.value,
        maxBytes: maxBytes.value,
        maxEntries: maxEntries.value,
        archiveBeforeDelete: policy.archiveBeforeDelete,
    }
}

/** Strictly older than the cutoff; equal timestamps are retained. */
export function isStrictlyOlderThan(occurredAt: Date, cutoff: Date): boolean {
    return occurredAt.getTime() < cutoff.getTime()
}

/** Organization is always compared; project/service narrow only when set. */
export function matchesRetentionScope(
    row: Pick<RuntimeLogRowScope, 'organizationId' | 'projectId' | 'serviceId'>,
    scope: RetentionScope
): boolean {
    if (row.organizationId !== scope.organizationId) return false
    if (scope.projectId !== null && row.projectId !== scope.projectId) {
        return false
    }
    if (scope.serviceId !== null && row.serviceId !== scope.serviceId) {
        return false
    }
    return true
}

export function policySpecificity(
    policy: Pick<StoredRetentionPolicy, 'projectId' | 'serviceId'>
): number {
    return (
        (policy.serviceId !== null ? 2 : 0) +
        (policy.projectId !== null ? 1 : 0)
    )
}

export function resolveEffectiveRetentionPolicy(
    policies: readonly StoredRetentionPolicy[],
    row: Pick<RuntimeLogRowScope, 'organizationId' | 'projectId' | 'serviceId'>
): EffectivePolicyResolution {
    const matching = policies
        .filter((policy) => matchesRetentionScope(row, policy))
        .sort((left, right) => {
            const rank = policySpecificity(right) - policySpecificity(left)
            if (rank !== 0) return rank
            return left.scopeKey.localeCompare(right.scopeKey)
        })
    const selected = matching[0]
    if (selected === undefined) return { kind: 'none' }
    const inspection = inspectStoredPolicy(selected)
    if (inspection.kind === 'invalid') {
        return {
            kind: 'invalid',
            policy: selected,
            error: inspection.error,
        }
    }
    if (inspection.kind === 'disabled') {
        return { kind: 'disabled', policy: selected }
    }
    return {
        kind: 'active',
        policy: selected,
        retentionDays: inspection.retentionDays,
        maxBytes: inspection.maxBytes,
        maxEntries: inspection.maxEntries,
        archiveBeforeDelete: inspection.archiveBeforeDelete,
    }
}

export function computeRetentionCutoff(
    retentionDays: number | null,
    now: Date
): Date | null {
    if (retentionDays === null) return null
    return new Date(now.getTime() - retentionDays * DAY_MS)
}

/**
 * True when every row matched by `candidate` is also matched by `broader`
 * while the candidate narrows at least one dimension.
 */
export function isNarrowerScope(
    candidate: StoredRetentionPolicy,
    broader: StoredRetentionPolicy
): boolean {
    if (candidate.organizationId !== broader.organizationId) return false
    if (candidate.scopeKey === broader.scopeKey) return false
    if (
        broader.projectId !== null &&
        candidate.projectId !== broader.projectId
    ) {
        return false
    }
    if (
        broader.serviceId !== null &&
        candidate.serviceId !== broader.serviceId
    ) {
        return false
    }
    return (
        (broader.projectId === null && candidate.projectId !== null) ||
        (broader.serviceId === null && candidate.serviceId !== null)
    )
}

export function narrowerPoliciesOf(
    policy: StoredRetentionPolicy,
    allPolicies: readonly StoredRetentionPolicy[]
): StoredRetentionPolicy[] {
    return allPolicies
        .filter((candidate) => isNarrowerScope(candidate, policy))
        .sort((left, right) => left.scopeKey.localeCompare(right.scopeKey))
}

export function scopeExclusionsFor(
    policy: StoredRetentionPolicy,
    allPolicies: readonly StoredRetentionPolicy[]
): ScopeExclusion[] {
    const seen = new Set<string>()
    const exclusions: ScopeExclusion[] = []
    for (const narrower of narrowerPoliciesOf(policy, allPolicies)) {
        const exclusion: ScopeExclusion | null =
            narrower.serviceId !== null
                ? {
                      kind: 'service',
                      serviceId: narrower.serviceId,
                      projectId: narrower.projectId,
                  }
                : narrower.projectId !== null
                  ? { kind: 'project', projectId: narrower.projectId }
                  : null
        if (exclusion === null) continue
        const key = JSON.stringify(exclusion)
        if (seen.has(key)) continue
        seen.add(key)
        exclusions.push(exclusion)
    }
    return exclusions
}

export function matchesRetentionExclusion(
    row: Pick<RuntimeLogRowScope, 'projectId' | 'serviceId'>,
    exclusion: ScopeExclusion
): boolean {
    if (exclusion.kind === 'project') {
        return row.projectId === exclusion.projectId
    }
    if (row.serviceId !== exclusion.serviceId) return false
    if (exclusion.projectId !== null && row.projectId !== exclusion.projectId) {
        return false
    }
    return true
}

export function excludedByNarrowerPolicy(
    row: Pick<RuntimeLogRowScope, 'projectId' | 'serviceId'>,
    exclusions: readonly ScopeExclusion[]
): boolean {
    return exclusions.some((exclusion) =>
        matchesRetentionExclusion(row, exclusion)
    )
}
