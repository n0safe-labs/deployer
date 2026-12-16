import z from 'zod/v4'

import { standard, standardDomainErrorContracts } from '@deployer/orpc-utils'

/**
 * Preview environment read model — exposes the `preview_environments` table
 * (previously write-only / dead) so the web UI can show real preview state:
 * active/expired, webhook-triggered, expiry, source metadata.
 */
export const previewEnvironmentSchema = z.object({
    id: z.string(),
    subdomain: z.string(),
    fullDomain: z.string(),
    sslEnabled: z.boolean(),
    isActive: z.boolean(),
    webhookTriggered: z.boolean(),
    expiresAt: z.string().nullable(),
    deploymentId: z.string().nullable(),
    metadata: z
        .object({
            pullRequestUrl: z.string().nullable().optional(),
            branchName: z.string().nullable().optional(),
            lastAccessedAt: z.string().nullable().optional(),
            accessCount: z.number().nullable().optional(),
        })
        .nullable()
        .optional(),
    createdAt: z.string(),
    updatedAt: z.string(),
})

export const listServicePreviewsOutputSchema = z.object({
    previews: z.array(previewEnvironmentSchema),
})

const previewOps = standard.zod(
    listServicePreviewsOutputSchema,
    'servicePreviews'
)

export const listServicePreviewsContract = previewOps
    .list()
    // The static segment lives in the params TEMPLATE: `.params()` defines the whole path, so a `.path("/previews")` before it
    // was silently dropped and this became `GET /deployments/{serviceId}`, colliding with `findById`.
    .input((b) => b.params((p) => p`/previews/${p('serviceId', z.uuid())}`))
    .output(listServicePreviewsOutputSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

// ─── Teardown a preview's resources ───────────────────────────────────────
//
// DEPLOY-104: retiring a preview removes what the run CREATED — the runner
// resource (swarm service / container) and the deployment's running work.
// Idempotent: a deployment whose row is already gone answers `alreadyGone`,
// so a retried teardown (PR close, TTL sweep, project delete) never fails on
// the second pass. Peer-only: fleet owns the preview lifecycle and calls this
// as the system actor, so there is no user to authorize.

export const previewTeardownOutputSchema = z.object({
    deploymentId: z.string(),
    /** The deployment was live and is now stopped/cancelled. */
    cancelled: z.boolean(),
    /** The runner resource was removed (or was already absent). */
    resourceRemoved: z.boolean(),
    /** No deployment row exists for this id. */
    alreadyGone: z.boolean(),
})

const previewTeardownOps = standard.zod(
    previewTeardownOutputSchema,
    'previewTeardown'
)

export const previewTeardownContract = previewTeardownOps
    .create()
    .input((b) =>
        b
            .params((p) => p`/previews/teardown/${p('deploymentId', z.uuid())}`)
            // Nothing to send: the deployment id is the whole request. Declared
            // explicitly so the builder does not default the body to the output.
            .body(z.object({}))
    )
    .output(previewTeardownOutputSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

// ─── Promote preview → stable ─────────────────────────────────────────────

export const promoteServicePreviewOutputSchema = z.object({
    promoted: z.boolean(),
    host: z.string().nullable(),
    reason: z.string().nullable().optional(),
    mappingId: z.string().nullable().optional(),
})

const promotePreviewOps = standard.zod(
    promoteServicePreviewOutputSchema,
    'promoteServicePreview'
)

export const promoteServicePreviewContract = promotePreviewOps
    .create()
    // As above: `.path("/previews/promote")` was dropped and this was `POST /deployments/{serviceId}`, which captured every
    // other single-segment POST (`/trigger`, `/trigger-event`, `/upload-bundle`) before its own route was reached.
    .input((b) =>
        b
            .params((p) => p`/previews/promote/${p('serviceId', z.uuid())}`)
            .body(z.object({ previewName: z.string().min(1) }))
    )
    .output(promoteServicePreviewOutputSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

// ─── Preview RUN (PROJ-164): a whole graph, not one service ──────────────
//
// The preview resolver produces the plan; this procedure executes it. The
// schema lives HERE, beside the procedure that carries it, so the executor
// (`parsePreviewRunPlan`) parses exactly the shape the caller was validated
// against — one definition, not two that can drift.

export const previewDependencyModeSchema = z.enum([
    /** Reuse the project's stable resource (its DB, its API). Never mutated. */
    'shared',
    /** Reuse the staging resource of the same project. Never mutated. */
    'staging',
    /** A resource this run creates and owns. */
    'isolated',
    /** A throwaway resource this run creates and owns. */
    'ephemeral',
    /** A resource outside the platform; only its URL is linked. */
    'external',
])
export type PreviewDependencyMode = z.infer<typeof previewDependencyModeSchema>

export const previewDependencySeedSchema = z.enum([
    'none',
    'schema',
    'latest-backup',
])

export const previewDependencyKindSchema = z.enum(['service', 'database'])

export const previewRunDependencySchema = z.object({
    /** The key the plan uses in `dependsOn` and `links` (`db`, `api`, `web`). */
    key: z.string().min(1),
    /** The deployer service to deploy when the mode is owned. Absent for an external link. */
    serviceId: z.uuid().nullable().optional(),
    /** Keys this dependency must be deployed after. */
    dependsOn: z.array(z.string().min(1)).default([]),
    mode: previewDependencyModeSchema,
    /** What the dependency is: a deployed service, or a database this run may create. */
    kind: previewDependencyKindSchema.default('service'),
    /** Schema/backup seeding. Only legal on resources this run creates — never on a shared one. */
    seed: previewDependencySeedSchema.default('none'),
    /** A URL to link when the dependency is external. */
    externalUrl: z.string().min(1).nullable().optional(),
    /** A pinned resource name; the executor derives a run-scoped one when absent. */
    resourceId: z.string().min(1).nullable().optional(),
})
export type PreviewRunDependency = z.infer<typeof previewRunDependencySchema>

export const previewRunPlanSchema = z.object({
    projectId: z.uuid(),
    /** The key of the entry service (the front end): deployed after every dependency. */
    rootKey: z.string().min(1),
    dependencies: z.array(previewRunDependencySchema).min(1),
    /**
     * Resolved link values per dependency key: `{ db: { DATABASE_URL: '…' } }`. The executor injects
     * them into the environment of every deployment that depends on that key.
     */
    links: z.record(z.string(), z.record(z.string(), z.string())).default({}),
})
export type PreviewRunPlan = z.infer<typeof previewRunPlanSchema>

export const deployPreviewRunOutputSchema = z.object({
    runId: z.string(),
    /** The run's execution layers, in graph order: only the first is queued. */
    waves: z.array(
        z.object({
            index: z.number().int().min(0),
            deployments: z.array(
                z.object({
                    key: z.string(),
                    mode: z.string(),
                    deploymentId: z.string().nullable(),
                })
            ),
        })
    ),
})
export type DeployPreviewRunOutput = z.infer<
    typeof deployPreviewRunOutputSchema
>

const previewRunOps = standard.zod(deployPreviewRunOutputSchema, 'previewRun')

/**
 * POST /previews/run
 *
 * Executes a resolved preview plan: creates (or links) every dependency the
 * plan names, orders the waves, and writes the run ledger BEFORE the first
 * wave. Peer-only like `previewTeardown`: fleet owns the PR lifecycle and
 * calls this as the system actor.
 */
export const deployPreviewRunContract = previewRunOps
    .create()
    .path('/previews/run')
    .input((b) =>
        b.body(
            z.object({
                plan: previewRunPlanSchema,
                /**
                 * DEPLOY-106: the pull request's head lives in a fork. Fleet reads it
                 * from the verified webhook; a fork run builds only when the project
                 * opted in and never receives the service's environment.
                 */
                isFork: z.boolean().default(false),
            })
        )
    )
    .output(deployPreviewRunOutputSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const previewRunTeardownOutputSchema = z.object({
    runId: z.string(),
    /** The run was already torn down; nothing was released again. */
    alreadyTornDown: z.boolean(),
    /** Only the resources this run OWNED, released by this call. */
    released: z.array(
        z.object({
            key: z.string(),
            resourceId: z.string().nullable(),
            deploymentId: z.string().nullable(),
        })
    ),
})
export type PreviewRunTeardownOutput = z.infer<
    typeof previewRunTeardownOutputSchema
>

const previewRunTeardownOps = standard.zod(
    previewRunTeardownOutputSchema,
    'previewRunTeardown'
)

/**
 * POST /previews/run/{runId}/teardown
 *
 * Releases what the run created and stops its still-running work. Idempotent:
 * a torn-down run answers `alreadyTornDown` instead of failing, so PR close,
 * TTL sweep and project delete can all call it.
 */
export const teardownPreviewRunContract = previewRunTeardownOps
    .create()
    .input((b) =>
        b
            .params((p) => p`/previews/run/${p('runId', z.uuid())}/teardown`)
            // Nothing to send: the run id is the whole request. Declared
            // explicitly so the builder does not default the body to the output.
            .body(z.object({}))
    )
    .output(previewRunTeardownOutputSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

// ─── F05: canonical preview policy ────────────────────────────────────────
//
// One interpretation of the group `previews.*` policy, shared by the fleet
// lifecycle, the provisioning path and the runtime executor. The bounds/defaults
// mirror `PROJECT_PREVIEW_POLICY_BOUNDS` / `PROJECT_PREVIEW_POLICY_DEFAULTS` in
// `@deployer/contracts-entities` (1..365 days, 1..50 legacy previews, default
// 30 days / 10 previews) without importing the entities package into this
// contract module.

export const previewTtlSchema = z.enum(['6h', '24h', '3d', '7d', 'merged'])
export type PreviewTtl = z.infer<typeof previewTtlSchema>

export const previewProtectionModeSchema = z.enum(['none', 'sign-in', 'token'])
export type PreviewProtectionMode = z.infer<typeof previewProtectionModeSchema>

export const previewDependencyAccessSchema = z.enum([
    'read-only',
    'namespaced',
    'read-write',
])
export type PreviewDependencyAccess = z.infer<
    typeof previewDependencyAccessSchema
>

export const previewSecretsPolicySchema = z.enum([
    'preview-scoped',
    'inherit-baseline',
    'none',
])
export type PreviewSecretsPolicy = z.infer<typeof previewSecretsPolicySchema>

export const previewSecretInheritanceModeSchema = z.enum([
    'none',
    'allow-list',
    'all',
])
export type PreviewSecretInheritanceMode = z.infer<
    typeof previewSecretInheritanceModeSchema
>

/** Explicit baseline inheritance rule: `allow-list` only inherits named keys. */
export const previewSecretInheritanceSchema = z.object({
    mode: previewSecretInheritanceModeSchema,
    allowKeys: z.array(z.string().min(1)).max(500),
})
export type PreviewSecretInheritance = z.infer<
    typeof previewSecretInheritanceSchema
>

/** Per-key classification; an unclassified key is treated as `secret`. */
export const previewSecretClassificationValueSchema = z.enum([
    'secret',
    'non-secret',
    'sealed',
])
export type PreviewSecretClassificationValue = z.infer<
    typeof previewSecretClassificationValueSchema
>

export const previewSecretClassificationSchema = z.record(
    z.string().min(1),
    previewSecretClassificationValueSchema
)
export type PreviewSecretClassification = z.infer<
    typeof previewSecretClassificationSchema
>

export const previewPolicySchema = z.object({
    enabled: z.boolean(),
    source: z.enum(['group', 'legacy', 'default']),
    baseline: z.string(),
    ttl: previewTtlSchema.nullable(),
    ttlHours: z.number().int().positive().nullable(),
    autoCleanupDays: z.number().int().positive(),
    maxConcurrent: z.number().int().min(1).max(100),
    maxPreviews: z.number().int().min(1).max(100),
    urlPattern: z.string().min(1).max(120),
    protection: previewProtectionModeSchema,
    approval: z.boolean(),
    dependencies: previewDependencyAccessSchema,
    secrets: previewSecretsPolicySchema,
    secretInheritance: previewSecretInheritanceSchema,
    secretClassification: previewSecretClassificationSchema,
    triggers: z.array(z.unknown()).nullable(),
    provides: z.record(z.string(), z.unknown()).nullable(),
})
export type PreviewPolicy = z.infer<typeof previewPolicySchema>

export type PreviewPolicyRawInput = {
    readonly groupSettings?: Record<string, unknown> | null
    readonly legacyProjectSettings?: unknown
}

const PREVIEW_POLICY_KEYS = [
    'previews.enabled',
    'previews.baseline',
    'previews.ttl',
    'previews.urlPattern',
    'previews.maxConcurrent',
    'previews.protection',
    'previews.approval',
    'previews.dependencies',
    'previews.secrets',
    'previews.secretInheritance',
    'previews.secretClassification',
    'previews.triggers',
    'previews.provides',
] as const

const PREVIEW_TTL_HOURS: Record<PreviewTtl, number | null> = {
    '6h': 6,
    '24h': 24,
    '3d': 72,
    '7d': 168,
    merged: null,
}

const DEFAULT_URL_PATTERN = 'pr-{number}.{service}.{domain}'

function recordOf(value: unknown): Record<string, unknown> | null {
    return typeof value === 'object' && value !== null && !Array.isArray(value)
        ? (value as Record<string, unknown>)
        : null
}

function hasOwn(record: Record<string, unknown> | null, key: string): boolean {
    return record !== null && Object.prototype.hasOwnProperty.call(record, key)
}

function boundedInt(
    value: unknown,
    min: number,
    max: number,
    fallback: number
): number {
    if (typeof value !== 'number' || !Number.isFinite(value)) return fallback
    return Math.min(max, Math.max(min, Math.round(value)))
}

function boundedDays(value: unknown, fallback: number): number {
    return boundedInt(value, 1, 365, fallback)
}

function legacyProject(
    legacyProjectSettings: unknown
): Record<string, unknown> | null {
    return recordOf(legacyProjectSettings)
}

function validLegacyPolicy(record: Record<string, unknown> | null): boolean {
    if (record === null) return false
    return (
        (typeof record.autoCleanupDays === 'number' &&
            Number.isFinite(record.autoCleanupDays)) ||
        (typeof record.maxPreviewEnvironments === 'number' &&
            Number.isFinite(record.maxPreviewEnvironments))
    )
}

/**
 * Parse a `previews.triggers` document. Absent/empty answers `null`; a string
 * is JSON-parsed and must be an array. Malformed input also answers `null` — the
 * problems helper reports it separately from the raw settings.
 */
function triggersDocument(raw: unknown): unknown[] | null {
    if (raw === undefined || raw === null || raw === '') return null
    if (Array.isArray(raw)) return raw as unknown[]
    if (typeof raw !== 'string') return null
    try {
        const parsed: unknown = JSON.parse(raw)
        return Array.isArray(parsed) ? parsed : null
    } catch {
        return null
    }
}

/** Parse a `previews.secretInheritance` object (or JSON string); malformed answers null. */
function secretInheritanceDocument(
    raw: unknown
): PreviewSecretInheritance | null {
    if (raw === undefined || raw === null || raw === '') return null
    let candidate: unknown = raw
    if (typeof raw === 'string') {
        try {
            candidate = JSON.parse(raw)
        } catch {
            return null
        }
    }
    const record = recordOf(candidate)
    if (record === null) return null
    const parsed = previewSecretInheritanceSchema.safeParse(record)
    return parsed.success ? parsed.data : null
}

/** Parse a `previews.secretClassification` map (or JSON string); malformed answers null. */
function secretClassificationDocument(
    raw: unknown
): PreviewSecretClassification | null {
    if (raw === undefined || raw === null || raw === '') return null
    let candidate: unknown = raw
    if (typeof raw === 'string') {
        try {
            candidate = JSON.parse(raw)
        } catch {
            return null
        }
    }
    const record = recordOf(candidate)
    if (record === null) return null
    const parsed = previewSecretClassificationSchema.safeParse(record)
    return parsed.success ? parsed.data : null
}

function defaultSecretInheritance(
    secrets: PreviewSecretsPolicy
): PreviewSecretInheritance {
    return {
        mode: secrets === 'inherit-baseline' ? 'all' : 'none',
        allowKeys: [],
    }
}

function validProvidesDocument(
    value: Record<string, unknown>
): Record<string, unknown> | null {
    if (typeof value.peer !== 'boolean' || typeof value.own !== 'boolean') {
        return null
    }
    if (!Array.isArray(value.shared)) return null
    if (
        value.namespaceBy !== undefined &&
        value.namespaceBy !== null &&
        typeof value.namespaceBy !== 'string'
    ) {
        return null
    }
    return value
}

function providesDocument(raw: unknown): Record<string, unknown> | null {
    if (raw === undefined || raw === null || raw === '') return null
    if (typeof raw === 'string') {
        try {
            const parsed: unknown = JSON.parse(raw)
            const record = recordOf(parsed)
            return record === null ? null : validProvidesDocument(record)
        } catch {
            return null
        }
    }
    const record = recordOf(raw)
    return record === null ? null : validProvidesDocument(record)
}

/**
 * Resolve the canonical preview policy from effective group settings with the
 * legacy project settings as fallback. Pure and total: no input throws.
 */
export function resolvePreviewPolicy(
    input: PreviewPolicyRawInput
): PreviewPolicy {
    const group = recordOf(input.groupSettings)
    const legacy = legacyProject(input.legacyProjectSettings)
    const stored = (key: string): unknown =>
        group !== null && Object.prototype.hasOwnProperty.call(group, key)
            ? group[key]
            : undefined

    const hasGroupPolicy = PREVIEW_POLICY_KEYS.some((key) => hasOwn(group, key))
    const source: PreviewPolicy['source'] = hasGroupPolicy
        ? 'group'
        : validLegacyPolicy(legacy)
          ? 'legacy'
          : 'default'

    // Legacy compatibility: previews were opt-in by project feature flag, but
    // projects without any stored `previews.enabled` key keep their existing
    // previews working. An explicit stored `false` always disables them.
    const storedEnabled = stored('previews.enabled')
    const enabled = typeof storedEnabled === 'boolean' ? storedEnabled : true

    const legacyDays = boundedDays(legacy?.autoCleanupDays, 30)
    const rawTtl = stored('previews.ttl')
    const parsedTtl = previewTtlSchema.safeParse(rawTtl)
    const ttl = parsedTtl.success ? parsedTtl.data : null
    const ttlHours = ttl === null ? legacyDays * 24 : PREVIEW_TTL_HOURS[ttl]
    const autoCleanupDays =
        ttlHours === null
            ? legacyDays
            : boundedDays(Math.round(ttlHours / 24), legacyDays)

    const rawMaxConcurrent = stored('previews.maxConcurrent')
    const legacyMax = boundedInt(legacy?.maxPreviewEnvironments, 1, 50, 10)
    const maxConcurrent =
        typeof rawMaxConcurrent === 'number' &&
        Number.isFinite(rawMaxConcurrent)
            ? boundedInt(rawMaxConcurrent, 1, 100, legacyMax)
            : legacyMax
    const maxPreviews = maxConcurrent

    const rawBaseline = stored('previews.baseline')
    const baseline =
        typeof rawBaseline === 'string' && rawBaseline.trim().length > 0
            ? rawBaseline.trim()
            : 'auto'
    const rawUrlPattern = stored('previews.urlPattern')
    const urlPattern =
        typeof rawUrlPattern === 'string' && rawUrlPattern.trim().length > 0
            ? rawUrlPattern.trim().slice(0, 120)
            : DEFAULT_URL_PATTERN

    const parsedProtection = previewProtectionModeSchema.safeParse(
        stored('previews.protection')
    )
    const parsedDependencies = previewDependencyAccessSchema.safeParse(
        stored('previews.dependencies')
    )
    const parsedSecrets = previewSecretsPolicySchema.safeParse(
        stored('previews.secrets')
    )
    const rawApproval = stored('previews.approval')
    const secrets: PreviewSecretsPolicy = parsedSecrets.success
        ? parsedSecrets.data
        : 'preview-scoped'
    const parsedInheritance = secretInheritanceDocument(
        stored('previews.secretInheritance')
    )
    const parsedClassification = secretClassificationDocument(
        stored('previews.secretClassification')
    )

    return {
        enabled,
        source,
        baseline,
        ttl,
        ttlHours,
        autoCleanupDays,
        maxConcurrent,
        maxPreviews,
        urlPattern,
        protection: parsedProtection.success ? parsedProtection.data : 'none',
        approval: typeof rawApproval === 'boolean' ? rawApproval : false,
        dependencies: parsedDependencies.success
            ? parsedDependencies.data
            : 'read-only',
        secrets,
        secretInheritance:
            parsedInheritance ?? defaultSecretInheritance(secrets),
        secretClassification: parsedClassification ?? {},
        triggers: triggersDocument(stored('previews.triggers')),
        provides: providesDocument(stored('previews.provides')),
    }
}

/**
 * Policy problems the runtime and fleet refuse before deploying. The optional
 * raw input is needed for the two JSON documents because a malformed stored
 * document resolves to `null` (indistinguishable from absent otherwise).
 */
export function previewPolicyProblems(
    policy: PreviewPolicy,
    raw?: PreviewPolicyRawInput
): readonly string[] {
    const problems: string[] = []
    if (policy.baseline === 'production') {
        if (policy.dependencies === 'read-write') {
            problems.push('preview_policy_production_write_refused')
        }
        if (
            policy.secrets === 'inherit-baseline' ||
            policy.secretInheritance.mode === 'all' ||
            (policy.secretInheritance.mode === 'allow-list' &&
                policy.secretInheritance.allowKeys.length > 0)
        ) {
            problems.push('preview_policy_production_secrets_refused')
        }
    }
    const pattern = policy.urlPattern
    if (
        !pattern.includes('{domain}') ||
        !(
            pattern.includes('{number}') ||
            pattern.includes('{service}') ||
            pattern.includes('{branch}')
        )
    ) {
        problems.push('preview_policy_url_pattern_invalid')
    }
    const group = recordOf(raw?.groupSettings)
    if (group !== null) {
        const rawTriggers = group['previews.triggers']
        if (
            hasOwn(group, 'previews.triggers') &&
            rawTriggers !== undefined &&
            rawTriggers !== null &&
            rawTriggers !== '' &&
            triggersDocument(rawTriggers) === null
        ) {
            problems.push('preview_policy_triggers_invalid')
        } else if (
            hasOwn(group, 'previews.triggers') &&
            rawTriggers !== undefined &&
            rawTriggers !== null &&
            rawTriggers !== ''
        ) {
            const rules = triggersDocument(rawTriggers) ?? []
            if (
                !rules.every(
                    (rule, index) => parseTriggerRule(rule, index) !== null
                )
            ) {
                problems.push('preview_policy_triggers_invalid')
            }
        }
        const rawProvides = group['previews.provides']
        if (
            hasOwn(group, 'previews.provides') &&
            rawProvides !== undefined &&
            rawProvides !== null &&
            rawProvides !== '' &&
            providesDocument(rawProvides) === null
        ) {
            problems.push('preview_policy_provides_invalid')
        }
        const rawInheritance = group['previews.secretInheritance']
        if (
            hasOwn(group, 'previews.secretInheritance') &&
            rawInheritance !== undefined &&
            rawInheritance !== null &&
            rawInheritance !== '' &&
            secretInheritanceDocument(rawInheritance) === null
        ) {
            problems.push('preview_policy_secret_inheritance_invalid')
        }
        const rawClassification = group['previews.secretClassification']
        if (
            hasOwn(group, 'previews.secretClassification') &&
            rawClassification !== undefined &&
            rawClassification !== null &&
            rawClassification !== '' &&
            secretClassificationDocument(rawClassification) === null
        ) {
            problems.push('preview_policy_secret_classification_invalid')
        }
    }
    return problems
}

/** When the policy expires a preview created now; `null` means "on merge only". */
export function previewPolicyTtlAt(
    policy: Pick<PreviewPolicy, 'ttlHours'>,
    now: Date
): Date | null {
    if (policy.ttlHours === null) return null
    return new Date(now.getTime() + policy.ttlHours * 3_600_000)
}

// ─── Trigger rule evaluation ──────────────────────────────────────────────

export type PreviewTriggerEvent =
    | 'pr_opened'
    | 'pr_updated'
    | 'pr_ready'
    | 'pr_labeled'
    | 'pr_closed'
    | 'pr_merged'
    | 'push'
    | 'tag'
    | 'comment'
    | 'schedule'
    | 'manual'
    | 'api'

export type PreviewTriggerAction = 'create' | 'destroy' | 'pause'

export type PreviewTriggerInput = {
    readonly event: PreviewTriggerEvent
    readonly branch?: string | null
    readonly baseBranch?: string | null
    readonly draft?: boolean
    readonly fork?: boolean
    readonly repo?: string
    readonly prNumber?: number | null
    readonly commit?: string
    readonly title?: string | null
    readonly author?: string | null
    /** Author's team: one name or a list; matching is ANY over the list. */
    readonly team?: string | readonly string[] | null
    /** Labels on the change; matching is ANY over the list (is_not means NONE). */
    readonly labels?: readonly string[]
    /** Changed file paths; matching is ANY over the list (is_not means NONE). */
    readonly paths?: readonly string[]
    /** Comment bodies (for `comment` events); matching is ANY over the list. */
    readonly comments?: readonly string[] | string | null
    readonly action: PreviewTriggerAction
}

const PREVIEW_TRIGGER_EVENTS = new Set<string>([
    'pr_opened',
    'pr_updated',
    'pr_ready',
    'pr_labeled',
    'pr_closed',
    'pr_merged',
    'push',
    'tag',
    'comment',
    'schedule',
    'manual',
    'api',
])
const PREVIEW_TRIGGER_ACTIONS = new Set<string>(['create', 'destroy', 'pause'])
const CONDITION_OPS = new Set<string>([
    'is',
    'is_not',
    'in',
    'glob',
    'regex',
    'contains',
    'exists',
])
const LIST_CONDITION_FIELDS = new Set<string>([
    'label',
    'labels',
    'path',
    'paths',
    'team',
    'teams',
    'comment',
    'comments',
])

type ConditionNode =
    | { readonly type: 'always' }
    | { readonly type: 'all'; readonly of: readonly ConditionNode[] }
    | { readonly type: 'any'; readonly of: readonly ConditionNode[] }
    | { readonly type: 'not'; readonly of: ConditionNode }
    | {
          readonly type: 'match'
          readonly field: string
          readonly op: string
          readonly value: unknown
      }

type TriggerRuleNode = {
    readonly name: string | null
    readonly on: readonly string[]
    readonly action: PreviewTriggerAction
    readonly condition: ConditionNode
}

function isScalar(value: unknown): value is string | number | boolean {
    return (
        typeof value === 'string' ||
        typeof value === 'number' ||
        typeof value === 'boolean'
    )
}

function parseCondition(value: unknown): ConditionNode | null {
    if (value === 'always') return { type: 'always' }
    const record = recordOf(value)
    if (record === null) return null
    const type =
        typeof record.type === 'string'
            ? record.type
            : record.match !== undefined
              ? 'match'
              : record.all !== undefined
                ? 'all'
                : record.any !== undefined
                  ? 'any'
                  : record.not !== undefined
                    ? 'not'
                    : null
    if (type === null) return null
    switch (type) {
        case 'always':
            return { type: 'always' }
        case 'all':
        case 'any': {
            const of = record.of ?? record[type]
            if (!Array.isArray(of)) return null
            const parsed: ConditionNode[] = []
            for (const entry of of) {
                const node = parseCondition(entry)
                if (node === null) return null
                parsed.push(node)
            }
            return { type, of: parsed }
        }
        case 'not': {
            const of = record.of ?? record.not
            const node = parseCondition(of)
            return node === null ? null : { type: 'not', of: node }
        }
        case 'match': {
            const source =
                record.match !== undefined && record.type === undefined
                    ? recordOf(record.match)
                    : record
            if (source === null) return null
            const field = source.field
            const op = source.op
            if (typeof field !== 'string' || field.length === 0) {
                return null
            }
            if (typeof op !== 'string' || !CONDITION_OPS.has(op)) return null
            const rawValue = source.value
            if (op === 'exists') {
                if (rawValue !== undefined && typeof rawValue !== 'boolean') {
                    return null
                }
            } else if (op === 'in') {
                if (!Array.isArray(rawValue) || !rawValue.every(isScalar)) {
                    return null
                }
            } else if (field === 'draft' || field === 'fork') {
                if (rawValue !== undefined && typeof rawValue !== 'boolean') {
                    return null
                }
            } else if (
                rawValue !== undefined &&
                !(
                    isScalar(rawValue) ||
                    (Array.isArray(rawValue) && rawValue.every(isScalar))
                )
            ) {
                return null
            }
            if (op !== 'exists' && LIST_CONDITION_FIELDS.has(field)) {
                const values = Array.isArray(rawValue) ? rawValue : [rawValue]
                if (
                    values.length === 0 ||
                    !values.every((entry) => typeof entry === 'string')
                ) {
                    return null
                }
            }
            if (op === 'regex') {
                const patterns = Array.isArray(rawValue) ? rawValue : [rawValue]
                for (const pattern of patterns) {
                    if (typeof pattern !== 'string') return null
                    try {
                        new RegExp(pattern)
                    } catch {
                        return null
                    }
                }
            }
            return { type: 'match', field, op, value: rawValue }
        }
        default:
            return null
    }
}

function parseTriggerRule(
    value: unknown,
    index: number
): TriggerRuleNode | null {
    const record = recordOf(value)
    if (record === null) return null
    const rawOn = record.on
    const on =
        typeof rawOn === 'string'
            ? [rawOn]
            : Array.isArray(rawOn) &&
                rawOn.every((entry) => typeof entry === 'string')
              ? rawOn
              : null
    if (
        on === null ||
        on.length === 0 ||
        !on.every((event) => PREVIEW_TRIGGER_EVENTS.has(event))
    ) {
        return null
    }
    const action = record.action
    if (typeof action !== 'string' || !PREVIEW_TRIGGER_ACTIONS.has(action)) {
        return null
    }
    const rawCondition = record.when ?? record.condition ?? { type: 'always' }
    const condition = parseCondition(rawCondition)
    if (condition === null) return null
    const name =
        typeof record.name === 'string' && record.name.trim().length > 0
            ? record.name
            : typeof record.id === 'string' && record.id.length > 0
              ? record.id
              : `rule-${String(index + 1)}`
    return {
        name,
        on,
        action: action as PreviewTriggerAction,
        condition,
    }
}

function scalarText(value: unknown): string | null {
    if (typeof value === 'string') return value
    if (typeof value === 'number' || typeof value === 'boolean') {
        return String(value)
    }
    return null
}

function globToRegExp(pattern: string): RegExp {
    let out = ''
    for (const char of pattern) {
        if (char === '*') out += '.*'
        else if (char === '?') out += '.'
        else if (/[.+^${}()|[\]\\]/.test(char)) out += `\\${char}`
        else out += char
    }
    return new RegExp(`^${out}$`)
}

function equalsValue(actual: unknown, wanted: unknown): boolean {
    if (typeof actual === 'boolean' || typeof wanted === 'boolean') {
        return actual === wanted
    }
    if (actual === null || actual === undefined) return wanted === null
    if (wanted === null || wanted === undefined) return false
    return scalarText(actual) === scalarText(wanted)
}

function fieldValue(
    field: string,
    input: PreviewTriggerInput
): { readonly known: boolean; readonly value: unknown } {
    switch (field) {
        case 'event':
            return { known: true, value: input.event }
        case 'branch':
            return { known: true, value: input.branch ?? '' }
        case 'baseBranch':
            return { known: true, value: input.baseBranch ?? '' }
        case 'draft':
            return { known: true, value: input.draft === true }
        case 'fork':
            return { known: true, value: input.fork === true }
        case 'repo':
            return { known: true, value: input.repo ?? '' }
        case 'prNumber':
            return { known: true, value: input.prNumber ?? null }
        case 'commit':
            return { known: true, value: input.commit ?? '' }
        case 'title':
            return { known: true, value: input.title ?? '' }
        case 'author':
            return { known: true, value: input.author ?? '' }
        case 'team':
        case 'teams': {
            const team = input.team
            return {
                known: true,
                value:
                    typeof team === 'string'
                        ? [team]
                        : team !== null && team !== undefined
                          ? [...team]
                          : [],
            }
        }
        case 'label':
        case 'labels':
            return { known: true, value: [...(input.labels ?? [])] }
        case 'path':
        case 'paths':
            return { known: true, value: [...(input.paths ?? [])] }
        case 'comment':
        case 'comments': {
            const comments = input.comments
            return {
                known: true,
                value:
                    typeof comments === 'string'
                        ? [comments]
                        : comments !== null && comments !== undefined
                          ? [...comments]
                          : [],
            }
        }
        default:
            return { known: false, value: undefined }
    }
}

function evaluateCondition(
    condition: ConditionNode,
    input: PreviewTriggerInput
): boolean {
    switch (condition.type) {
        case 'always':
            return true
        case 'all':
            return condition.of.every((entry) =>
                evaluateCondition(entry, input)
            )
        case 'any':
            return condition.of.some((entry) => evaluateCondition(entry, input))
        case 'not':
            return !evaluateCondition(condition.of, input)
        case 'match': {
            const { known, value: actual } = fieldValue(condition.field, input)
            // Unknown fields never match (documented contract).
            if (!known) return false
            const wanted = condition.value
            const op = condition.op
            const listField = LIST_CONDITION_FIELDS.has(condition.field)
            if (op === 'exists') {
                const exists = listField
                    ? Array.isArray(actual) && actual.length > 0
                    : actual !== null &&
                      actual !== undefined &&
                      (typeof actual !== 'string' || actual.length > 0)
                return wanted === false ? !exists : exists
            }
            if (condition.field === 'draft' || condition.field === 'fork') {
                const wantedBool = wanted === undefined ? true : wanted === true
                if (op === 'is') return actual === wantedBool
                if (op === 'is_not') return actual !== wantedBool
                if (op === 'in') {
                    return (wanted as unknown[]).some((entry) =>
                        equalsValue(actual, entry)
                    )
                }
            }
            const wantedValues = Array.isArray(wanted) ? wanted : [wanted]
            const actualValues: unknown[] = listField
                ? Array.isArray(actual)
                    ? actual
                    : []
                : [actual]
            const testOne = (item: unknown, candidate: unknown): boolean => {
                const actualText = scalarText(item)
                const wantedText = scalarText(candidate)
                if (wantedText === null) return false
                switch (op) {
                    case 'is':
                        return equalsValue(item, candidate)
                    case 'is_not':
                        return !equalsValue(item, candidate)
                    case 'glob':
                        return (
                            actualText !== null &&
                            globToRegExp(wantedText).test(actualText)
                        )
                    case 'regex':
                        return (
                            actualText !== null &&
                            new RegExp(wantedText).test(actualText)
                        )
                    case 'contains':
                        return (
                            actualText
                                ?.toLowerCase()
                                .includes(wantedText.toLowerCase()) ?? false
                        )
                    default:
                        return false
                }
            }
            if (listField) {
                if (op === 'is_not') {
                    return actualValues.every((item) =>
                        wantedValues.every((candidate) =>
                            testOne(item, candidate)
                        )
                    )
                }
                if (op === 'in') {
                    return actualValues.some((item) =>
                        wantedValues.some((candidate) =>
                            equalsValue(item, candidate)
                        )
                    )
                }
                return actualValues.some((item) =>
                    wantedValues.some((candidate) => testOne(item, candidate))
                )
            }
            if (op === 'in') {
                return wantedValues.some((entry) => equalsValue(actual, entry))
            }
            if (op === 'is_not') {
                return wantedValues.every((entry) => testOne(actual, entry))
            }
            return wantedValues.some((entry) => testOne(actual, entry))
        }
    }
}

/**
 * Evaluate the stored trigger rules for one event/action. An empty list matches
 * (previews run without custom rules); malformed rules or conditions refuse to
 * match with `preview_policy_triggers_invalid`.
 */
export function evaluatePreviewTriggerRules(
    rules: readonly unknown[],
    input: PreviewTriggerInput
): { matched: boolean; reason: string | null } {
    if (rules.length === 0) return { matched: true, reason: null }
    const parsed: TriggerRuleNode[] = []
    for (const [index, rule] of rules.entries()) {
        const node = parseTriggerRule(rule, index)
        if (node === null) {
            return { matched: false, reason: 'preview_policy_triggers_invalid' }
        }
        parsed.push(node)
    }
    const matched = parsed.some(
        (rule) =>
            rule.action === input.action &&
            rule.on.includes(input.event) &&
            evaluateCondition(rule.condition, input)
    )
    return matched
        ? { matched: true, reason: null }
        : { matched: false, reason: 'preview_policy_trigger_not_matched' }
}

// ─── Preview URL rendering ────────────────────────────────────────────────

function sanitizeLabelWithFallback(value: string, fallback: string): string {
    let out = ''
    let lastDash = true
    for (const ch of value.toLowerCase()) {
        const code = ch.charCodeAt(0)
        const allowed =
            (code >= 48 && code <= 57) ||
            (code >= 97 && code <= 122) ||
            code === 45
        if (allowed) {
            if (ch === '-' && lastDash) continue
            out += ch
            lastDash = ch === '-'
        } else {
            if (lastDash) continue
            out += '-'
            lastDash = true
        }
    }
    while (out.endsWith('-')) out = out.slice(0, -1)
    return out.length > 0 ? out : fallback
}

function sanitizeLabel(value: string): string {
    return sanitizeLabelWithFallback(value, 'x')
}

function sanitizeBranch(value: string | null | undefined): string {
    if (value === null || value === undefined) return 'branch'
    return sanitizeLabelWithFallback(value, 'branch')
}

/** Render a preview hostname from the policy pattern, sanitized to DNS labels. */
export function applyPreviewUrlPattern(
    pattern: string,
    vars: {
        readonly number: number
        readonly service: string
        readonly branch: string | null
        readonly domain: string
    }
): string {
    const replacements: Record<string, string> = {
        '{number}': String(vars.number),
        '{service}': sanitizeLabel(vars.service || 'service'),
        '{branch}': sanitizeBranch(vars.branch),
        '{domain}': vars.domain
            .toLowerCase()
            .split('.')
            .map((label) => sanitizeLabel(label))
            .join('.'),
    }
    let rendered = pattern
    for (const [token, value] of Object.entries(replacements)) {
        rendered = rendered.split(token).join(value)
    }
    const labels = rendered
        .toLowerCase()
        .split('.')
        .map((label) => sanitizeLabel(label))
    while (labels.length > 0 && labels[0] === '') labels.shift()
    while (labels.length > 0 && labels[labels.length - 1] === '') labels.pop()
    return labels.join('.')
}
