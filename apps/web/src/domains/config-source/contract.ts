import { oc } from '@orpc/contract'
import { z } from 'zod'

/**
 * PLANNED CONTRACT — git-backed configuration (FEAT-160) + resolved preview
 * dependency policy (PROJ-164).
 *
 * The API/service half is owned by another agent and is not merged yet, so this
 * router is declared here, in the web layer, and `endpoints.ts` binds the
 * existing oRPC client to it. It is the single place to point at `orpc.*` once
 * the procedures land:
 *
 *   configSource.status   | configSource.history | configSource.diff
 *   configSource.plan     | configSource.apply   | configSource.rollback
 *
 * Shapes are the minimum the surface renders. Nothing here is persisted,
 * derived or defaulted by the web — every value comes from the API or is absent.
 */

export const configCommitSchema = z.object({
    /** Full commit sha; the identity a plan/apply/rollback is bound to. */
    sha: z.string().min(1),
    shortSha: z.string().min(1),
    message: z.string(),
    authorName: z.string(),
    authorEmail: z.string(),
    /** ISO-8601. */
    committedAt: z.string(),
    /** Signature present on the commit (GPG/SSH). */
    signed: z.boolean(),
    /** Signature valid AND the key is trusted by the server. */
    verified: z.boolean(),
})
export type ConfigCommit = z.infer<typeof configCommitSchema>

export const configRepositorySchema = z.object({
    provider: z.enum(['local', 'github', 'gitlab', 'gitea', 'bitbucket']),
    url: z.string(),
    branch: z.string(),
    /** Layout root this project reads: `org/`, `projects/<p>/`, `services/<s>/`. */
    path: z.string(),
    syncStatus: z.enum(['in-sync', 'behind', 'ahead', 'diverged', 'unknown']),
    lastSyncedAt: z.string().nullable(),
})
export type ConfigRepository = z.infer<typeof configRepositorySchema>

export const configDriftKindSchema = z.enum(['added', 'removed', 'changed'])

export const configDriftEntrySchema = z.object({
    /** Canonical field path, e.g. `services.api.env.DATABASE_URL`. */
    field: z.string().min(1),
    /** Live value; secrets are hashes/refs, never plaintext. */
    live: z.string().nullable(),
    /** Value the commit declares. */
    desired: z.string().nullable(),
    kind: configDriftKindSchema,
})
export type ConfigDriftEntry = z.infer<typeof configDriftEntrySchema>

export const configDriftSchema = z.object({
    detected: z.boolean(),
    /** Server-authored one-liner the banner renders verbatim. */
    summary: z.string(),
    entries: z.array(configDriftEntrySchema),
})
export type ConfigDrift = z.infer<typeof configDriftSchema>

export const managedFieldSchema = z.object({
    /** Field path the file owns, e.g. `services.api.domains[0].host`. */
    field: z.string().min(1),
    /** File inside the repo that declares it. */
    source: z.string().min(1),
})
export type ManagedField = z.infer<typeof managedFieldSchema>

export const configSourceStatusSchema = z.object({
    projectId: z.string().min(1),
    repository: configRepositorySchema.nullable(),
    /** Head commit currently synced; null when the repo has never synced. */
    currentCommit: configCommitSchema.nullable(),
    drift: configDriftSchema,
    managedFields: z.array(managedFieldSchema),
    /** Append-only revision the live state corresponds to (PROJ-029). */
    liveRevisionId: z.string().nullable(),
})
export type ConfigSourceStatus = z.infer<typeof configSourceStatusSchema>

export const configHistorySchema = z.object({
    commits: z.array(configCommitSchema),
    nextCursor: z.string().nullable(),
})
export type ConfigHistory = z.infer<typeof configHistorySchema>

export const configDiffEntrySchema = z.object({
    field: z.string().min(1),
    live: z.string().nullable(),
    commit: z.string().nullable(),
    kind: configDriftKindSchema,
})
export type ConfigDiffEntry = z.infer<typeof configDiffEntrySchema>

export const configDiffSchema = z.object({
    /** Commit the diff is computed from; null means the live state. */
    base: z.string().nullable(),
    /** Commit the diff is computed to. */
    target: z.string().min(1),
    entries: z.array(configDiffEntrySchema),
})
export type ConfigDiff = z.infer<typeof configDiffSchema>

export const dependencyLinkModeSchema = z.enum([
    'shared',
    'staging',
    'isolated',
    'ephemeral',
    'external',
])
export type DependencyLinkMode = z.infer<typeof dependencyLinkModeSchema>

export const resolvedDependencyNodeSchema = z.object({
    /** Stable node id inside the plan (service id or `external:<ref>`). */
    id: z.string().min(1),
    service: z.string().min(1),
    mode: dependencyLinkModeSchema,
    /** Environment the reused/created resource belongs to. */
    environment: z.string().nullable(),
    /** Concrete target the plan resolved (service/env/URL); null when unknown. */
    target: z.string().nullable(),
})
export type ResolvedDependencyNode = z.infer<
    typeof resolvedDependencyNodeSchema
>

export const resolvedDependencyEdgeSchema = z.object({
    from: z.string().min(1),
    to: z.string().min(1),
    /** Env var the link is injected as, e.g. `DATABASE_URL`. */
    link: z.string().min(1),
    /** Whether the value is a secret ref rather than a literal. */
    secret: z.boolean(),
})
export type ResolvedDependencyEdge = z.infer<
    typeof resolvedDependencyEdgeSchema
>

export const resolvedDependencyGraphSchema = z.object({
    nodes: z.array(resolvedDependencyNodeSchema),
    edges: z.array(resolvedDependencyEdgeSchema),
})
export type ResolvedDependencyGraph = z.infer<
    typeof resolvedDependencyGraphSchema
>

export const configPlanActionSchema = z.object({
    id: z.string().min(1),
    resource: z.enum([
        'service',
        'environment',
        'domain',
        'variable',
        'secret',
    ]),
    verb: z.enum(['create', 'update', 'delete', 'no-change']),
    /** Human summary supplied by the planner. */
    summary: z.string(),
    changes: z.array(
        z.object({
            field: z.string().min(1),
            from: z.string().nullable(),
            to: z.string().nullable(),
            secret: z.boolean(),
        })
    ),
})
export type ConfigPlanAction = z.infer<typeof configPlanActionSchema>

export const configPlanSchema = z.object({
    /** Hash the apply must echo back; apply is refused when it does not match. */
    planHash: z.string().min(1),
    commit: configCommitSchema,
    generatedAt: z.string(),
    summary: z.object({
        create: z.number(),
        update: z.number(),
        delete: z.number(),
        noChange: z.number(),
    }),
    actions: z.array(configPlanActionSchema),
    /** PROJ-164: the resolved preview/multi-app dependency graph. */
    dependencies: resolvedDependencyGraphSchema,
})
export type ConfigPlan = z.infer<typeof configPlanSchema>

export const configApplyResultSchema = z.object({
    operationId: z.string().min(1),
    commit: z.string().min(1),
    status: z.enum(['applied', 'refused', 'failed']),
    appliedAt: z.string().nullable(),
    /** Server-authored reason when status is not `applied`. */
    reason: z.string().nullable(),
})
export type ConfigApplyResult = z.infer<typeof configApplyResultSchema>

const projectInput = z.object({ projectId: z.string().min(1) })

export const configSourceContract = oc.router({
    status: oc.input(projectInput).output(configSourceStatusSchema),

    history: oc
        .input(
            projectInput.extend({
                limit: z.number().int().min(1).max(100).default(25),
                cursor: z.string().optional(),
            })
        )
        .output(configHistorySchema),

    /** Diff of a commit (default: head) against the live state. */
    diff: oc
        .input(
            projectInput.extend({
                target: z.string().optional(),
                base: z.string().optional(),
            })
        )
        .output(configDiffSchema),

    /** Dry-run. Omitting `commit` plans the synced head. */
    plan: oc
        .input(projectInput.extend({ commit: z.string().optional() }))
        .output(configPlanSchema),

    apply: oc
        .input(
            projectInput.extend({
                commit: z.string().min(1),
                planHash: z.string().min(1),
            })
        )
        .output(configApplyResultSchema),

    rollback: oc
        .input(
            projectInput.extend({
                toCommit: z.string().min(1),
                planHash: z.string().min(1),
            })
        )
        .output(configApplyResultSchema),
})

/** What the gap state names when the API has not shipped the procedures yet. */
export const CONFIG_SOURCE_PROCEDURES = [
    'configSource.status',
    'configSource.history',
    'configSource.diff',
    'configSource.plan',
    'configSource.apply',
    'configSource.rollback',
] as const
