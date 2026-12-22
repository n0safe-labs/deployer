import { oc } from '@orpc/contract'
import z from 'zod/v4'

import { standard, standardDomainErrorContracts } from '@deployer/orpc-utils'

import {
    DEPLOYER_MANIFEST_API_VERSION,
    deployerManifestSchema,
    manifestChangeActionSchema,
    manifestChangeSchema,
    manifestConfigValueSchema,
    manifestEnvironmentSchema,
    manifestIssueSchema,
    manifestPlanSummarySchema,
    manifestPreviewViewSchema,
    manifestResolvedConfigSchema,
    manifestServiceSchema,
} from '../manifest/schemas'

/**
 * CONFIG-REPOSITORY CONTRACT (FEAT-160).
 *
 * A git-backed repository of YAML documents describing the platform:
 *
 *     org/<org>.yaml
 *     projects/<p>/project.yaml
 *     services/<s>/service.yaml
 *     environments/<e>.yaml
 *
 * ── THE MANIFEST SCHEMA IS NOT FORKED HERE ──────────────────────────────────
 * Every document either IS or EMBEDS the manifest agent's schema:
 *  - a project document embeds a whole `deployerManifestSchema`;
 *  - a service document embeds a `manifestServiceSchema`;
 *  - an environment document embeds a `manifestEnvironmentSchema`;
 *  - the organization document carries a `manifestConfigValue` map, the same
 *    value type the manifest's `config.organization` level uses.
 * The repository therefore cannot describe anything `deployer.yaml` cannot, and
 * a new manifest field is writable from the repo the day it lands.
 *
 * ── INHERITANCE ─────────────────────────────────────────────────────────────
 * There is exactly ONE merge rule in the system and it is the manifest's
 * (`mergeConfigLevels` in `manifest-diff.ts`): organization → project →
 * service, key by key, a later level wins and `null` removes the key. Nothing
 * in this feature invents a second precedence model.
 */

const commitShaSchema = z
    .string()
    .min(7)
    .max(64)
    .regex(/^[0-9a-f]+$/, 'a git commit sha')

const configRepoNameSchema = z
    .string()
    .min(1)
    .max(100)
    .regex(
        /^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/,
        'use lowercase letters, digits and dashes'
    )

// ─── Documents ──────────────────────────────────────────────────────────────

/** `org/<org>.yaml` — the single tenant plus the organization config level. */
export const configRepoOrgDocumentSchema = z
    .object({
        apiVersion: z.literal(DEPLOYER_MANIFEST_API_VERSION),
        kind: z.literal('Organization'),
        name: configRepoNameSchema,
        displayName: z.string().optional(),
        /** Becomes `manifests[].config.organization` for every project. */
        config: z.record(z.string(), manifestConfigValueSchema).default({}),
    })
    .strict()
export type ConfigRepoOrgDocument = z.infer<typeof configRepoOrgDocumentSchema>

/**
 * `projects/<p>/project.yaml` — the manifest plus the one thing a manifest
 * cannot carry: which platform account owns the project. A UUID in a shared
 * repository is meaningless in another installation; inventing an owner would
 * be a fabricated grant.
 */
export const configRepoProjectDocumentSchema = z
    .object({
        apiVersion: z.literal(DEPLOYER_MANIFEST_API_VERSION),
        kind: z.literal('Project'),
        ownerEmail: z.email(),
        manifest: deployerManifestSchema,
    })
    .strict()
export type ConfigRepoProjectDocument = z.infer<
    typeof configRepoProjectDocumentSchema
>

/** `services/<s>/service.yaml` — one service contributed to a project manifest. */
export const configRepoServiceDocumentSchema = z
    .object({
        apiVersion: z.literal(DEPLOYER_MANIFEST_API_VERSION),
        kind: z.literal('Service'),
        /** The project manifest this service belongs to. */
        project: configRepoNameSchema,
        service: manifestServiceSchema,
    })
    .strict()
export type ConfigRepoServiceDocument = z.infer<
    typeof configRepoServiceDocumentSchema
>

/** `environments/<e>.yaml` — an environment every project may declare. */
export const configRepoEnvironmentDocumentSchema = z
    .object({
        apiVersion: z.literal(DEPLOYER_MANIFEST_API_VERSION),
        kind: z.literal('Environment'),
        environment: manifestEnvironmentSchema,
    })
    .strict()
export type ConfigRepoEnvironmentDocument = z.infer<
    typeof configRepoEnvironmentDocumentSchema
>

export const configRepoDocumentSchema = z.discriminatedUnion('kind', [
    configRepoOrgDocumentSchema,
    configRepoProjectDocumentSchema,
    configRepoServiceDocumentSchema,
    configRepoEnvironmentDocumentSchema,
])
export type ConfigRepoDocument = z.infer<typeof configRepoDocumentSchema>

/** File path → document kind. A file whose `kind` disagrees is refused. */
export const CONFIG_REPO_LAYOUT = [
    { kind: 'Organization', pattern: /^org\/[a-z0-9][a-z0-9-]*\.yaml$/ },
    {
        kind: 'Project',
        pattern: /^projects\/[a-z0-9][a-z0-9-]*\/project\.yaml$/,
    },
    {
        kind: 'Service',
        pattern: /^services\/[a-z0-9][a-z0-9-]*\/service\.yaml$/,
    },
    {
        kind: 'Environment',
        pattern: /^environments\/[a-z0-9][a-z0-9-]*\.yaml$/,
    },
] as const

// ─── Commit trust ───────────────────────────────────────────────────────────

export const configCommitTrustSchema = z.object({
    status: z.enum(['trusted', 'untrusted']),
    /** Which rule accepted it; null when nothing did. */
    via: z.enum(['signature', 'author', 'open']).nullable(),
    signerFingerprint: z.string().nullable(),
})
export type ConfigCommitTrust = z.infer<typeof configCommitTrustSchema>

export const configCommitSchema = z.object({
    sha: z.string(),
    parents: z.array(z.string()),
    authorName: z.string(),
    authorEmail: z.string(),
    authoredAt: z.string(),
    subject: z.string(),
    trust: configCommitTrustSchema,
})
export type ConfigCommit = z.infer<typeof configCommitSchema>

export const configRepoStatusSchema = z.object({
    head: configCommitSchema.nullable(),
    remoteUrl: z.string().nullable(),
    /** The checked-out branch (or the configured branch on detached HEAD). */
    branch: z.string(),
    /** Uncommitted or untracked files: a plan from a dirty tree is refused. */
    dirty: z.boolean(),
    policy: z.object({
        trustedSigners: z.array(z.string()),
        trustedAuthors: z.array(z.string()),
        allowUntrusted: z.boolean(),
    }),
    revisionCount: z.number().int().nonnegative(),
})
export type ConfigRepoStatus = z.infer<typeof configRepoStatusSchema>

// ─── Plan ───────────────────────────────────────────────────────────────────

export const configRepoFileIssueSchema = z.object({
    /** Repository path (or `<composed>` for a cross-file error). */
    file: z.string(),
    message: z.string(),
})
export type ConfigRepoFileIssue = z.infer<typeof configRepoFileIssueSchema>

/** One project's slice of a repo plan — the manifest engine's own shapes. */
export const configRepoProjectPlanSchema = z.object({
    project: z.string(),
    /** Null when the project does not exist yet (create). */
    projectId: z.uuid().nullable(),
    manifestHash: z.string(),
    planHash: z.string(),
    noop: z.boolean(),
    summary: manifestPlanSummarySchema,
    changes: z.array(manifestChangeSchema),
    issues: z.array(manifestIssueSchema),
    resolvedConfig: manifestResolvedConfigSchema,
    preview: manifestPreviewViewSchema.nullable(),
})
export type ConfigRepoProjectPlan = z.infer<typeof configRepoProjectPlanSchema>

export const configPlanSchema = z.object({
    commit: z.string(),
    /** Hash of every project plan; `apply` refuses a different one. */
    planHash: z.string(),
    trust: configCommitTrustSchema,
    /** The org document, when the commit contains one. */
    organization: z.string().nullable(),
    projects: z.array(configRepoProjectPlanSchema),
    /** Documents that failed validation. Non-empty means apply is refused. */
    errors: z.array(configRepoFileIssueSchema),
    summary: z.object({
        create: z.number().int().nonnegative(),
        update: z.number().int().nonnegative(),
        unchanged: z.number().int().nonnegative(),
        errors: z.number().int().nonnegative(),
    }),
})
export type ConfigPlan = z.infer<typeof configPlanSchema>

// ─── Apply / rollback ───────────────────────────────────────────────────────

export const configRepoAppliedProjectSchema = z.object({
    project: z.string(),
    projectId: z.uuid(),
    applied: z.array(
        z.object({
            entity: z.string(),
            name: z.string(),
            action: z.enum(['create', 'update']),
        })
    ),
    /** Changes deliberately not performed (removal never deletes). */
    skipped: z.array(z.object({ name: z.string(), reason: z.string() })),
})
export type ConfigRepoAppliedProject = z.infer<
    typeof configRepoAppliedProjectSchema
>

export const configApplyResultSchema = z.object({
    commit: z.string(),
    planHash: z.string(),
    revisionId: z.uuid().nullable(),
    /** False when the same commit+plan was already applied: apply is idempotent. */
    applied: z.boolean(),
    projects: z.array(configRepoAppliedProjectSchema),
    appliedAt: z.string().nullable(),
})
export type ConfigApplyResult = z.infer<typeof configApplyResultSchema>

export const configRollbackResultSchema = configApplyResultSchema.extend({
    rolledBackTo: z.string(),
})
export type ConfigRollbackResult = z.infer<typeof configRollbackResultSchema>

// ─── Drift / history / lock ─────────────────────────────────────────────────

export const configDriftSchema = z.object({
    commit: z.string(),
    planHash: z.string(),
    drifted: z.boolean(),
    projects: z.array(
        z.object({
            project: z.string(),
            projectId: z.uuid(),
            managed: z.boolean(),
            changes: z.array(
                z.object({
                    entity: z.string(),
                    name: z.string(),
                    action: manifestChangeActionSchema,
                    fields: z.array(z.string()),
                })
            ),
        })
    ),
    /** Live resources no file declares. Reported, never deleted. */
    unmanaged: z.object({
        projects: z.array(z.string()),
        services: z.array(z.object({ project: z.string(), name: z.string() })),
        environments: z.array(
            z.object({ project: z.string(), name: z.string() })
        ),
    }),
})
export type ConfigDrift = z.infer<typeof configDriftSchema>

export const configRevisionSchema = z.object({
    id: z.uuid(),
    commit: z.string(),
    parents: z.array(z.string()),
    authorName: z.string(),
    authorEmail: z.string(),
    operation: z.enum(['apply', 'rollback']),
    rollbackOf: z.string().nullable(),
    /** The plan the caller approved. */
    expectedPlanHash: z.string(),
    /** The plan recomputed at apply time; a mismatch is a stale/dirty plan. */
    actualPlanHash: z.string(),
    appliedAt: z.string(),
    appliedBy: z.string().nullable(),
})
export type ConfigRevision = z.infer<typeof configRevisionSchema>

// ─── Dashboard config revisions (PROJ-029) ──────────────────────────────────
// A dashboard edit has no commit; it snapshots the resource it belongs to. The
// git history above stays commit-shaped (the source page reads it by sha), so a
// dashboard row has its OWN shape instead of a nullable commit in `history`.

export const configResourceTypeSchema = z.enum([
    'project',
    'service',
    'environment',
])

export const configResourceRevisionSchema = z.object({
    id: z.uuid(),
    resourceType: configResourceTypeSchema,
    resourceId: z.uuid(),
    operation: z.enum(['apply', 'rollback']),
    /** For a rollback: the revision that was re-applied. */
    rollbackOf: z.string().nullable(),
    parentRevisionId: z.uuid().nullable(),
    /** Fingerprint of the redacted snapshot (never the config itself). */
    snapshotHash: z.string().nullable(),
    appliedAt: z.string(),
    appliedBy: z.string().nullable(),
})
export type ConfigResourceRevision = z.infer<
    typeof configResourceRevisionSchema
>

export const configRevisionDiffChangeSchema = z.object({
    /** Dotted/indexed path inside the resource snapshot, e.g. `settings.autoDeployEnabled`. */
    path: z.string(),
    kind: z.enum(['added', 'removed', 'changed']),
    /** True for a credential: `before`/`after` are withheld on purpose. */
    redacted: z.boolean(),
    before: z.unknown(),
    after: z.unknown(),
})
export type ConfigRevisionDiffChange = z.infer<
    typeof configRevisionDiffChangeSchema
>

export const configRevisionDiffSchema = z.object({
    from: z.uuid(),
    to: z.uuid(),
    resourceType: configResourceTypeSchema,
    resourceId: z.uuid(),
    changes: z.array(configRevisionDiffChangeSchema),
})
export type ConfigRevisionDiff = z.infer<typeof configRevisionDiffSchema>

/** One configuration path a restore changes, with how it changes. */
export const configRestoreKeySchema = z.object({
    /** Dotted/indexed snapshot path, e.g. `environmentVariables.FOO`. */
    key: z.string(),
    kind: z.enum(['added', 'removed', 'changed']),
})
export type ConfigRestoreKey = z.infer<typeof configRestoreKeySchema>

export const configRevisionRestoreSchema = z.object({
    /** The NEW revision the restore appended. */
    revisionId: z.uuid(),
    /** The revision whose config was restored. */
    restoredRevisionId: z.uuid(),
    resourceType: configResourceTypeSchema,
    resourceId: z.uuid(),
    /** Paths left at their current value because the stored value is a secret. */
    skippedSecrets: z.array(z.string()),
    appliedAt: z.string(),
    /**
     * Field-level changes the restore made (current revision → restored
     * revision). Additive (E07): a restore states exactly what it changed.
     */
    changes: z.array(configRevisionDiffChangeSchema).default([]),
    /** The exact configuration keys that changed, named by path. */
    keys: z.array(configRestoreKeySchema).default([]),
})
export type ConfigRevisionRestore = z.infer<typeof configRevisionRestoreSchema>

/**
 * E07 restore preview: what restoring `targetRevisionId` WOULD change,
 * computed from the CURRENT (latest) dashboard revision with no effects.
 * `skippedSecrets` are the redacted paths the restore will leave at their
 * live value. A git revision is refused, exactly as restore refuses it.
 */
export const configRevisionRestorePreviewSchema = z.object({
    /** The revision the caller asked to restore. */
    targetRevisionId: z.uuid(),
    /** The current (latest) dashboard revision; null only if none exists. */
    currentRevisionId: z.uuid().nullable(),
    resourceType: configResourceTypeSchema,
    resourceId: z.uuid(),
    /** Field-level changes current → target, secrets redacted. */
    changes: z.array(configRevisionDiffChangeSchema),
    /** The exact configuration keys that will change. */
    keys: z.array(configRestoreKeySchema),
    /** Redacted paths that will not be restored (left at their live value). */
    skippedSecrets: z.array(z.string()),
})
export type ConfigRevisionRestorePreview = z.infer<
    typeof configRevisionRestorePreviewSchema
>

export const configManagedSchema = z.object({
    /** Fields the applied files own, per resource (the UI write lock). */
    resources: z.array(
        z.object({
            resource: z.enum([
                'organization',
                'project',
                'environment',
                'service',
            ]),
            name: z.string(),
            project: z.string().nullable(),
            fields: z.array(z.string()),
        })
    ),
})
export type ConfigManaged = z.infer<typeof configManagedSchema>

export const configSyncResultSchema = z.object({
    updated: z.boolean(),
    from: z.string().nullable(),
    to: z.string().nullable(),
    remoteUrl: z.string(),
})
export type ConfigSyncResult = z.infer<typeof configSyncResultSchema>

// ─── Connections (H07 feature 1) ────────────────────────────────────────────
// A tenant-scoped git remote. The access token is write-only: it may appear on
// the connect body and is NEVER mapped back in a view (`hasAccessToken` says
// whether one was stored). `remoteUrl` is validated credential-free and
// redacted again on output.

export const configRepoConnectionProviderSchema = z.enum([
    'github',
    'gitlab',
    'bitbucket',
    'gitea',
    'generic',
])
export type ConfigRepoConnectionProvider = z.infer<
    typeof configRepoConnectionProviderSchema
>

export const configRepoConnectionSchema = z.object({
    id: z.uuid(),
    organizationId: z.string(),
    name: z.string(),
    provider: configRepoConnectionProviderSchema,
    /** Credential-free / redacted remote URL; never includes a token. */
    remoteUrl: z.string(),
    branch: z.string(),
    /** True when a sealed token is stored. The token itself never leaves the service. */
    hasAccessToken: z.boolean(),
    isActive: z.boolean(),
    createdBy: z.string().nullable(),
    createdAt: z.string(),
    updatedAt: z.string(),
})
export type ConfigRepoConnection = z.infer<typeof configRepoConnectionSchema>

export const configRepoConnectionsSchema = z.object({
    connections: z.array(configRepoConnectionSchema),
})
export type ConfigRepoConnections = z.infer<typeof configRepoConnectionsSchema>

export const configRepoConnectionConnectSchema = z.object({
    name: z.string().trim().min(1).max(100),
    provider: configRepoConnectionProviderSchema.optional(),
    remoteUrl: z.string().trim().min(1).max(2000),
    branch: z.string().trim().min(1).max(200).default('main'),
    /** Write-only token; omitted/blank leaves the connection on ambient git credentials. */
    accessToken: z.string().min(1).max(4096).optional(),
})
export type ConfigRepoConnectionConnect = z.input<
    typeof configRepoConnectionConnectSchema
>
export type ConfigRepoConnectionConnectInput = z.output<
    typeof configRepoConnectionConnectSchema
>

export const configRepoConnectionConnectResultSchema = z.object({
    connection: configRepoConnectionSchema,
})
export type ConfigRepoConnectionConnectResult = z.infer<
    typeof configRepoConnectionConnectResultSchema
>

export const configRepoConnectionDisconnectSchema = z.object({
    connectionId: z.uuid(),
})
export type ConfigRepoConnectionDisconnect = z.infer<
    typeof configRepoConnectionDisconnectSchema
>

export const configRepoConnectionDisconnectResultSchema = z.object({
    disconnected: z.literal(true),
    connectionId: z.uuid(),
})
export type ConfigRepoConnectionDisconnectResult = z.infer<
    typeof configRepoConnectionDisconnectResultSchema
>

// ─── Publish (write / push / pull request) ──────────────────────────────────
// `apply` reads a commit; it never writes one. The publish path is the explicit
// other half: the server renders the documents it would write, the caller
// approves the preview hash, and only then are files committed and pushed. A
// pull request is a pushed branch plus the provider's compare URL — no token is
// stored here, so the result says whether a URL could be built.

export const configRepoFileDraftSchema = z.object({
    /** Repository-relative path under the layout (`projects/<p>/project.yaml`, …). */
    path: z
        .string()
        .min(1)
        .max(500)
        .regex(/^[a-zA-Z0-9._/-]+$/, 'a repository path'),
    /** The document as YAML text. The server validates it before writing. */
    content: z.string().min(1).max(2_000_000),
})
export type ConfigRepoFileDraft = z.infer<typeof configRepoFileDraftSchema>

export const configPublishModeSchema = z.enum(['push', 'pull-request'])
export type ConfigPublishMode = z.infer<typeof configPublishModeSchema>

export const configPublishFileDiffSchema = z.object({
    /** Repository-relative path the publish would write. */
    path: z.string().min(1),
    /**
     * How the draft differs from the base commit: `added` (not in the base),
     * `modified` (different bytes) or `unchanged` (identical bytes). The content
     * itself is deliberately absent: the preview is reviewable without shipping
     * every document back to the caller.
     */
    status: z.enum(['added', 'modified', 'unchanged']),
})
export type ConfigPublishFileDiff = z.infer<typeof configPublishFileDiffSchema>

export const configPublishPreviewSchema = z.object({
    /** The canonical files the server would write, in layout order. */
    files: z.array(configRepoFileDraftSchema),
    /** Per-file change status against `baseCommit` (paths and status only). */
    fileDiff: z.array(configPublishFileDiffSchema).default([]),
    /** Hash of the approved file set; `publish` refuses a different one. */
    previewHash: z.string().min(1),
    /** The commit the write is based on; null for an empty repository. */
    baseCommit: z.string().nullable(),
    /** The branch a push would update, or the branch a pull request would create. */
    branch: z.string().min(1),
    mode: configPublishModeSchema,
    /** The working tree has uncommitted changes: a publish is refused. */
    dirty: z.boolean(),
    /** False with a reason when the repository has no remote/branch to publish to. */
    canPublish: z.boolean(),
    blockers: z.array(z.string()),
})
export type ConfigPublishPreview = z.infer<typeof configPublishPreviewSchema>

export const configPublishResultSchema = z.object({
    mode: configPublishModeSchema,
    /** The commit the server created. */
    commit: z.string(),
    branch: z.string(),
    pushed: z.boolean(),
    /**
     * A real pull/merge request created through the provider API when a token
     * exists, or the provider's compare URL when no token is configured. Null
     * for a plain push.
     */
    pullRequestUrl: z.string().nullable(),
    /** True only when the provider API created the pull/merge request. */
    pullRequestCreated: z.boolean().default(false),
    /**
     * The provider's compare URL, deterministic from the remote URL. Also the
     * honest degraded path when a pull-request publish has no API token.
     */
    compareUrl: z.string().nullable(),
    previewHash: z.string().min(1),
    publishedAt: z.string(),
})
export type ConfigPublishResult = z.infer<typeof configPublishResultSchema>

// ─── Input schemas shared with the BFF slice ─────────────────────────────────
// Declared once so the project service and the BFF screen contract validate the
// exact same body; the BFF imports these instead of forking shapes.

export const configRepoCommitShaSchema = commitShaSchema

export const configRepoPlanInputSchema = z.object({
    commit: commitShaSchema.optional(),
})
export const configRepoApplyInputSchema = z.object({
    commit: commitShaSchema,
    planHash: z.string().min(1),
})
export const configRepoRollbackInputSchema = z.object({
    toCommit: commitShaSchema,
    planHash: z.string().min(1).optional(),
})
export const configRepoDriftInputSchema = z.object({
    commit: commitShaSchema.optional(),
})
export const configRepoHistorySchema = z.object({
    revisions: z.array(configRevisionSchema),
})
export type ConfigRepoHistory = z.infer<typeof configRepoHistorySchema>
export const configRepoHistoryInputSchema = z.object({
    limit: z.number().int().min(1).max(200).default(50),
})
export const configRepoManagedInputSchema = z.object({
    project: z.string().optional(),
    service: z.string().optional(),
})
export const configRepoSyncInputSchema = z.object({
    branch: z.string().min(1).optional(),
})
export const configRepoPublishPreviewInputSchema = z.object({
    files: z.array(configRepoFileDraftSchema).min(1).max(1000),
    mode: configPublishModeSchema.default('push'),
    branch: z.string().min(1).max(200).optional(),
    message: z.string().min(1).max(500).default('Update config'),
})
export const configRepoPublishInputSchema = z.object({
    files: z.array(configRepoFileDraftSchema).min(1).max(1000),
    mode: configPublishModeSchema.default('push'),
    branch: z.string().min(1).max(200).optional(),
    message: z.string().min(1).max(500),
    /** The preview the caller approved; a different file set is refused. */
    previewHash: z.string().min(1),
    /** The commit the preview was rendered from. */
    baseCommit: commitShaSchema.nullable().optional(),
})

// ─── Procedures ─────────────────────────────────────────────────────────────
// POST throughout: plan/apply are commands (apply writes state), and a proxy
// that cached a GET must never be able to replay one.

const statusOps = standard.zod(configRepoStatusSchema, 'configStatus')
export const configRepoStatusContract = statusOps
    .create()
    .summary('Repository head, dirty state and trust policy')
    .path('/config-repo/status')
    .input((b) => b.body(z.object({})))
    .output(configRepoStatusSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

const connectionsOps = standard.zod(
    configRepoConnectionsSchema,
    'configRepoConnections'
)
export const configRepoConnectionsContract = connectionsOps
    .create()
    .summary('Active configuration repository connections for this tenant')
    .path('/config-repo/connections')
    .input((b) => b.body(z.object({})))
    .output(configRepoConnectionsSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

const connectOps = standard.zod(
    configRepoConnectionConnectResultSchema,
    'configRepoConnect'
)
export const configRepoConnectContract = connectOps
    .create()
    .summary('Connect and prove a tenant configuration repository (admin)')
    .path('/config-repo/connections/connect')
    .input((b) => b.body(configRepoConnectionConnectSchema))
    .output(configRepoConnectionConnectResultSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

const disconnectOps = standard.zod(
    configRepoConnectionDisconnectResultSchema,
    'configRepoDisconnect'
)
export const configRepoDisconnectContract = disconnectOps
    .create()
    .summary('Disconnect a tenant configuration repository (admin)')
    .path('/config-repo/connections/disconnect')
    .input((b) => b.body(configRepoConnectionDisconnectSchema))
    .output(configRepoConnectionDisconnectResultSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

const planOps = standard.zod(configPlanSchema, 'configPlan')
export const configRepoPlanContract = planOps
    .create()
    .summary('Diff a repository commit against live state (no effects)')
    .path('/config-repo/plan')
    .input((b) => b.body(configRepoPlanInputSchema))
    .output(configPlanSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

const applyOps = standard.zod(configApplyResultSchema, 'configApply')
export const configRepoApplyContract = applyOps
    .create()
    .summary('Apply a repository commit (idempotent, ledgered)')
    .path('/config-repo/apply')
    .input((b) => b.body(configRepoApplyInputSchema))
    .output(configApplyResultSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

const rollbackOps = standard.zod(configRollbackResultSchema, 'configRollback')
export const configRepoRollbackContract = rollbackOps
    .create()
    .summary('Roll back by applying a prior commit')
    .path('/config-repo/rollback')
    .input((b) => b.body(configRepoRollbackInputSchema))
    .output(configRollbackResultSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

const driftOps = standard.zod(configDriftSchema, 'configDrift')
export const configRepoDriftContract = driftOps
    .create()
    .summary('Compare the repository with live state')
    .path('/config-repo/drift')
    .input((b) => b.body(configRepoDriftInputSchema))
    .output(configDriftSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

const historyOps = standard.zod(configRepoHistorySchema, 'configHistory')
export const configRepoHistoryContract = historyOps
    .create()
    .summary('The config revision ledger')
    .path('/config-repo/history')
    .input((b) => b.body(configRepoHistoryInputSchema))
    .output(configRepoHistorySchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

const managedOps = standard.zod(configManagedSchema, 'configManaged')
export const configRepoManagedContract = managedOps
    .create()
    .summary('Fields the applied files own (the UI write lock)')
    .path('/config-repo/managed')
    .input((b) => b.body(configRepoManagedInputSchema))
    .output(configManagedSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

const syncOps = standard.zod(configSyncResultSchema, 'configSync')
export const configRepoSyncContract = syncOps
    .create()
    .summary('Fast-forward the local repository from its remote')
    .path('/config-repo/sync')
    .input((b) => b.body(configRepoSyncInputSchema))
    .output(configSyncResultSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

const revisionsOps = standard.zod(
    z.object({ revisions: z.array(configResourceRevisionSchema) }),
    'configRevisions'
)
export const configRepoRevisionsContract = revisionsOps
    .create()
    .summary('Dashboard config revisions of one resource (newest first)')
    .path('/config-repo/revisions')
    .input((b) =>
        b.body(
            z.object({
                resourceType: configResourceTypeSchema,
                resourceId: z.uuid(),
                limit: z.number().int().min(1).max(200).default(50),
            })
        )
    )
    .output(z.object({ revisions: z.array(configResourceRevisionSchema) }))
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

const diffOps = standard.zod(configRevisionDiffSchema, 'configRevisionDiff')
export const configRepoDiffContract = diffOps
    .create()
    .summary('Field-level diff between two dashboard config revisions')
    .path('/config-repo/diff')
    .input((b) => b.body(z.object({ from: z.uuid(), to: z.uuid() })))
    .output(configRevisionDiffSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

const restoreOps = standard.zod(
    configRevisionRestoreSchema,
    'configRevisionRestore'
)
export const configRepoRestoreContract = restoreOps
    .create()
    .summary('Restore a dashboard config revision (appends a new revision)')
    .path('/config-repo/restore')
    .input((b) => b.body(z.object({ revisionId: z.uuid() })))
    .output(configRevisionRestoreSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

const restorePreviewOps = standard.zod(
    configRevisionRestorePreviewSchema,
    'configRevisionRestorePreview'
)
export const configRepoRestorePreviewContract = restorePreviewOps
    .create()
    .summary(
        'Preview a dashboard revision restore: exact keys, field diff, skipped secrets (no effects)'
    )
    .path('/config-repo/restore/preview')
    .input((b) => b.body(z.object({ revisionId: z.uuid() })))
    .output(configRevisionRestorePreviewSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

const publishPreviewOps = standard.zod(
    configPublishPreviewSchema,
    'configPublishPreview'
)

/**
 * Render and validate a publish WITHOUT effects. The files the caller sends are
 * checked against the repository layout and each document's schema, rendered in
 * canonical order, and hashed. `publish` must receive that hash, so the bytes
 * that were reviewed are the bytes that are written.
 */
export const configRepoPublishPreviewContract = publishPreviewOps
    .create()
    .summary('Preview the files a publish would write (no effects)')
    .path('/config-repo/publish/preview')
    .input((b) => b.body(configRepoPublishPreviewInputSchema))
    .output(configPublishPreviewSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

const publishOps = standard.zod(configPublishResultSchema, 'configPublish')

/** The explicit write path: commit the approved files and optionally push a branch. */
export const configRepoPublishContract = publishOps
    .create()
    .summary('Commit and push approved config files (never silent)')
    .path('/config-repo/publish')
    .input((b) => b.body(configRepoPublishInputSchema))
    .output(configPublishResultSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const configRepoContract = oc.router({
    status: configRepoStatusContract,
    connections: configRepoConnectionsContract,
    connect: configRepoConnectContract,
    disconnect: configRepoDisconnectContract,
    plan: configRepoPlanContract,
    apply: configRepoApplyContract,
    rollback: configRepoRollbackContract,
    drift: configRepoDriftContract,
    history: configRepoHistoryContract,
    revisions: configRepoRevisionsContract,
    diff: configRepoDiffContract,
    restore: configRepoRestoreContract,
    restorePreview: configRepoRestorePreviewContract,
    managed: configRepoManagedContract,
    sync: configRepoSyncContract,
    publishPreview: configRepoPublishPreviewContract,
    publish: configRepoPublishContract,
})
export type ConfigRepoContract = typeof configRepoContract
