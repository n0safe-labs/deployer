import { oc } from '@orpc/contract'
import z from 'zod/v4'

import { standard, standardDomainErrorContracts } from '@deployer/orpc-utils'

import { releaseStatusSchema } from './board'

/**
 * Releases — screen-shaped procedures for the dashboard's Releases section.
 *
 * ── WHAT A "RELEASE" IS HERE ────────────────────────────────────────────────
 * The runtime calls it a deployment: one attempt to put one service into one environment. The
 * operator's word is a release, so every name below says release and no screen learns the
 * runtime's vocabulary. The Board links to `/releases?run=<id>`, and that id is the release id.
 *
 * ── WHY EVERY BLOCK CARRIES ITS OWN `notChecked` ────────────────────────────
 * A row's service name comes from the project service, its approval from the runtime, the
 * insights from identity. One dead source must not blank the screen, and "could not read" is not
 * "none": a block that failed is empty AND named, so the page can say "not checked".
 *
 * ── WHY MUTATIONS RETURN WHAT THE SCREEN NEEDS NEXT ─────────────────────────
 * Retry and roll back start a NEW release; the answer carries its id so the page can move to it.
 * The runtime still decides whether the action is allowed (409 on a wrong state, 403 on a role);
 * the BFF forwards, never re-implements, and the refusal reaches the person unchanged.
 *
 * Every exported symbol is prefixed `release…` (index.ts re-exports with `export *`).
 */

// ── Shared pieces ───────────────────────────────────────────────────────────

export const releaseSourceSchema = z.enum([
    'github',
    'gitlab',
    'git',
    'upload',
    'custom',
])

export const releaseLogLevelSchema = z.enum(['debug', 'info', 'warn', 'error'])

/** One release as a row of the list. Names are resolved server-side, `null` when unreadable. */
export const releaseRowSchema = z.object({
    id: z.string(),
    /** The container's name, or `run <id prefix>` when the run has none yet. */
    name: z.string(),
    serviceId: z.string(),
    serviceName: z.string().nullable(),
    projectId: z.string().nullable(),
    projectName: z.string().nullable(),
    environment: z.string(),
    status: releaseStatusSchema,
    source: releaseSourceSchema,
    branch: z.string().nullable(),
    /** The full commit sha, when the release came from a repository. */
    commit: z.string().nullable(),
    /** The pull request the release came from, when the trigger was one. */
    pullRequestNumber: z.number().int().positive().nullable(),
    /** The uploaded archive's name, when the source was an upload. */
    fileName: z.string().nullable(),
    /** The image the release runs, for an image-sourced service. */
    image: z.string().nullable(),
    /** The immutable digest the release ran, when the engine named it. */
    imageDigest: z.string().nullable(),
    /** Where the release answers, once it deployed successfully. */
    domainUrl: z.string().nullable(),
    triggeredBy: z.string().nullable(),
    createdAt: z.string(),
    /** When the release settled; `null` while it is still moving. */
    finishedAt: z.string().nullable(),
    durationMs: z.number().nullable(),
    progressPercent: z.number().nullable(),
    /** The runtime's one-line reason when the release failed. */
    summary: z.string().nullable(),
    inFlight: z.boolean(),
    canCancel: z.boolean(),
    canRetry: z.boolean(),
})
export type ReleaseRow = z.output<typeof releaseRowSchema>

// ── List ────────────────────────────────────────────────────────────────────

export const releaseListSortSchema = z.enum(['createdAt', 'status'])

export const releaseListInputSchema = z.object({
    /** Matches service names (the runtime has no text search of its own). */
    q: z.string().max(200).optional(),
    status: releaseStatusSchema.optional(),
    environment: z.string().min(1).max(128).optional(),
    serviceId: z.uuid().optional(),
    sortBy: releaseListSortSchema.default('createdAt'),
    sortDirection: z.enum(['asc', 'desc']).default('desc'),
    limit: z.coerce.number().int().min(1).max(100).default(20),
    offset: z.coerce.number().int().min(0).default(0),
})
export type ReleaseListInput = z.input<typeof releaseListInputSchema>
/** The query as the server sees it: defaults applied. */
export type ReleaseListQuery = z.output<typeof releaseListInputSchema>

export const releaseListSchema = z.object({
    items: z.array(releaseRowSchema),
    /** Every release matching the filters, not only this page. */
    total: z.number(),
    /** The service the list is narrowed to, when it is. */
    service: z.object({ id: z.string(), name: z.string().nullable() }).nullable(),
    /** `services`: names could not be read, so rows may lack them (and a name search could not run). */
    notChecked: z.array(z.enum(['releases', 'services', 'projects'])),
    generatedAt: z.string(),
})
export type ReleaseList = z.output<typeof releaseListSchema>

const releaseListOps = standard.zod(releaseListSchema, 'releaseList')

export const releaseListContract = releaseListOps
    .list()
    .path('/releases')
    .input((b) => b.query(releaseListInputSchema))
    .output(releaseListSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

// ── Detail ──────────────────────────────────────────────────────────────────

export const releasePhaseSchema = z.object({
    id: z.enum(['queued', 'build', 'deploy', 'outcome']),
    label: z.string(),
    state: z.enum(['done', 'running', 'failed', 'cancelled', 'waiting']),
    startedAt: z.string().nullable(),
    finishedAt: z.string().nullable(),
    durationMs: z.number().nullable(),
    detail: z.string().nullable(),
})
export type ReleasePhase = z.output<typeof releasePhaseSchema>

export const releaseApprovalSchema = z.object({
    id: z.string(),
    status: z.enum(['pending', 'approved', 'rejected', 'expired']),
    requestedBy: z.string().nullable(),
    requestedByName: z.string().nullable(),
    /** True when the caller asked for this release: the runtime will not let them approve it. */
    requestedByYou: z.boolean(),
    requiredRole: z.string(),
    decidedBy: z.string().nullable(),
    decidedByName: z.string().nullable(),
    decidedAt: z.string().nullable(),
    comment: z.string().nullable(),
    expiresAt: z.string(),
    createdAt: z.string(),
})
export type ReleaseApproval = z.output<typeof releaseApprovalSchema>

export const releaseRollbackTargetSchema = z.object({
    id: z.string(),
    name: z.string(),
    commit: z.string().nullable(),
    createdAt: z.string(),
})
export type ReleaseRollbackTarget = z.output<typeof releaseRollbackTargetSchema>

export const releaseRollbackEntrySchema = z.object({
    id: z.string(),
    fromReleaseId: z.string(),
    toReleaseId: z.string(),
    status: z.enum(['pending', 'in_progress', 'completed', 'failed', 'cancelled']),
    reason: z.string().nullable(),
    errorMessage: z.string().nullable(),
    createdAt: z.string(),
    completedAt: z.string().nullable(),
})
export type ReleaseRollbackEntry = z.output<typeof releaseRollbackEntrySchema>

/** The last observed answer of the release's health URL; `null` when it was never probed. */
export const releaseVerificationSchema = z.object({
    url: z.string().nullable(),
    ok: z.boolean(),
    statusCode: z.number().nullable(),
    checkedAt: z.string(),
    error: z.string().nullable(),
})
export type ReleaseVerification = z.output<typeof releaseVerificationSchema>

export const releaseDetailSchema = releaseRowSchema.extend({
    image: z.string().nullable(),
    imageDigest: z.string().nullable(),
    repositoryUrl: z.string().nullable(),
    pullRequestNumber: z.number().nullable(),
    domainUrl: z.string().nullable(),
    healthCheckUrl: z.string().nullable(),
    errorMessage: z.string().nullable(),
    etaSeconds: z.number().nullable(),
    phases: z.array(releasePhaseSchema),
    approval: releaseApprovalSchema.nullable(),
    /** Older successes of the same service and environment, newest first. */
    rollbackTargets: z.array(releaseRollbackTargetSchema),
    rollbacks: z.array(releaseRollbackEntrySchema),
    verification: releaseVerificationSchema.nullable(),
    /** Blocks that could not be read are empty above and named here. */
    notChecked: z.array(
        z.enum(['services', 'projects', 'approval', 'rollbackTargets', 'rollbacks'])
    ),
    generatedAt: z.string(),
})
export type ReleaseDetail = z.output<typeof releaseDetailSchema>

const releaseDetailOps = standard.zod(releaseDetailSchema, 'releaseDetail')

export const releaseGetContract = releaseDetailOps
    .read({ idFieldName: 'id', idSchema: z.uuid() })
    .input((b) => b.params((p) => p`/releases/run/${p('id', z.uuid())}`))
    .output(releaseDetailSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

// ── Logs ────────────────────────────────────────────────────────────────────

export const releaseLogLineSchema = z.object({
    id: z.string(),
    at: z.string(),
    level: releaseLogLevelSchema,
    phase: z.string().nullable(),
    step: z.string().nullable(),
    text: z.string(),
})

export const releaseLogsSchema = z.object({
    /** The newest lines, oldest first. */
    lines: z.array(releaseLogLineSchema),
    /** Lines the release has recorded in all (for this filter). */
    total: z.number(),
    /** True when older lines exist than the ones returned. */
    hasOlder: z.boolean(),
    /** Phases seen in the window, to fill the phase filter. */
    phases: z.array(z.string()),
    generatedAt: z.string(),
})
export type ReleaseLogs = z.output<typeof releaseLogsSchema>

const releaseLogsOps = standard.zod(releaseLogsSchema, 'releaseLogs')

export const releaseLogsContract = releaseLogsOps
    .read({ idFieldName: 'id', idSchema: z.uuid() })
    .input((b) =>
        b
            .params((p) => p`/releases/run/${p('id', z.uuid())}/logs`)
            .query(
                z.object({
                    level: releaseLogLevelSchema.optional(),
                    phase: z.string().min(1).max(128).optional(),
                    limit: z.coerce.number().int().min(1).max(500).default(300),
                })
            )
    )
    .output(releaseLogsSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const releaseLogsFileSchema = z.object({
    filename: z.string(),
    content: z.string(),
    /** True when the file was cut at the download limit: it is not the whole log. */
    truncated: z.boolean(),
})
export type ReleaseLogsFile = z.output<typeof releaseLogsFileSchema>

const releaseLogsFileOps = standard.zod(releaseLogsFileSchema, 'releaseLogsFile')

export const releaseLogsDownloadContract = releaseLogsFileOps
    .read({ idFieldName: 'id', idSchema: z.uuid() })
    .input((b) => b.params((p) => p`/releases/run/${p('id', z.uuid())}/logs/download`))
    .output(releaseLogsFileSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

// ── Start ───────────────────────────────────────────────────────────────────

export const releaseTriggerInputSchema = z.object({
    serviceId: z.uuid(),
    /**
     * The environment to release into (a project environment's id). Left out, the runtime
     * releases to `production`, which may park the release for approval.
     */
    environmentId: z.uuid().optional(),
    /** Git services only: release this branch instead of the one saved on the service. */
    branch: z.string().trim().min(1).max(255).optional(),
    /** Git services only: release this commit (full or short sha) instead of the branch head. */
    commitSha: z.string().trim().min(4).max(64).optional(),
})
export type ReleaseTriggerInput = z.input<typeof releaseTriggerInputSchema>

export const releaseTriggerResultSchema = z.object({
    /** The release that was started; the screen opens it next. */
    releaseId: z.string(),
    /** `awaiting_approval` when a production release is parked until someone approves it. */
    status: releaseStatusSchema,
    message: z.string(),
})
export type ReleaseTriggerResult = z.output<typeof releaseTriggerResultSchema>

const releaseTriggerOps = standard.zod(releaseTriggerResultSchema, 'releaseTrigger')

/** Starts a release of one service, from the source the service is configured with. */
export const releaseTriggerContract = releaseTriggerOps
    .create()
    .path('/releases')
    .input((b) => b.body(releaseTriggerInputSchema))
    .output(releaseTriggerResultSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

// ── Actions on one release ──────────────────────────────────────────────────

export const releaseCancelResultSchema = z.object({
    id: z.string(),
    message: z.string(),
})
export type ReleaseCancelResult = z.output<typeof releaseCancelResultSchema>

const releaseCancelOps = standard.zod(releaseCancelResultSchema, 'releaseCancel')

export const releaseCancelContract = releaseCancelOps
    .create()
    .input((b) =>
        b
            .params((p) => p`/releases/run/${p('id', z.uuid())}/cancel`)
            .body(z.object({ reason: z.string().max(500).optional() }).optional())
    )
    .output(releaseCancelResultSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/** Retry and roll back both START a new release; its id is what the screen opens next. */
export const releaseStartedSchema = z.object({
    /** The release that was started. */
    id: z.string(),
    message: z.string(),
})
export type ReleaseStarted = z.output<typeof releaseStartedSchema>

const releaseRetryOps = standard.zod(releaseStartedSchema, 'releaseRetry')

export const releaseRetryContract = releaseRetryOps
    .create()
    .input((b) =>
        b
            .params((p) => p`/releases/run/${p('id', z.uuid())}/retry`)
            .body(z.object({}).optional())
    )
    .output(releaseStartedSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

const releaseRollbackOps = standard.zod(releaseStartedSchema, 'releaseRollback')

export const releaseRollbackContract = releaseRollbackOps
    .create()
    .input((b) =>
        b
            .params((p) => p`/releases/run/${p('id', z.uuid())}/rollback`)
            .body(
                z.object({
                    /** The earlier release to restore. */
                    targetId: z.uuid(),
                    reason: z.string().max(500).optional(),
                })
            )
    )
    .output(releaseStartedSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

const releasePromoteOps = standard.zod(releaseStartedSchema, 'releasePromote')

/**
 * Send the build a release already runs to another environment of the same service. Nothing is
 * rebuilt: the target environment deploys the exact image and digest. A production target with
 * approval required parks the new release until someone approves it.
 */
export const releasePromoteContract = releasePromoteOps
    .create()
    .input((b) =>
        b
            .params((p) => p`/releases/run/${p('id', z.uuid())}/promote`)
            .body(
                z.object({
                    /** The environment to promote into (a project environment's id). */
                    environmentId: z.uuid(),
                    note: z.string().max(500).optional(),
                })
            )
    )
    .output(releaseStartedSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const releaseDecisionResultSchema = z.object({
    id: z.string(),
    approvalStatus: z.enum(['pending', 'approved', 'rejected', 'expired']),
    releaseStatus: releaseStatusSchema,
})
export type ReleaseDecisionResult = z.output<typeof releaseDecisionResultSchema>

const releaseApproveOps = standard.zod(releaseDecisionResultSchema, 'releaseApprove')

export const releaseApproveContract = releaseApproveOps
    .create()
    .input((b) =>
        b
            .params((p) => p`/releases/run/${p('id', z.uuid())}/approve`)
            .body(z.object({ comment: z.string().max(2000).optional() }).optional())
    )
    .output(releaseDecisionResultSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

const releaseRejectOps = standard.zod(releaseDecisionResultSchema, 'releaseReject')

export const releaseRejectContract = releaseRejectOps
    .create()
    .input((b) =>
        b
            .params((p) => p`/releases/run/${p('id', z.uuid())}/reject`)
            .body(z.object({ reason: z.string().min(1).max(2000) }))
    )
    .output(releaseDecisionResultSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

const releaseProbeOps = standard.zod(releaseVerificationSchema, 'releaseProbe')

/** Re-probe the release's recorded health URL from the server. */
export const releaseProbeContract = releaseProbeOps
    .create()
    .input((b) =>
        b
            .params((p) => p`/releases/run/${p('id', z.uuid())}/probe-health`)
            .body(z.object({}).optional())
    )
    .output(releaseVerificationSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

// ── Approvals waiting for a decision ────────────────────────────────────────

export const releasePendingApprovalSchema = z.object({
    id: z.string(),
    releaseId: z.string(),
    serviceName: z.string().nullable(),
    environment: z.string(),
    requestedByName: z.string().nullable(),
    requestedByYou: z.boolean(),
    requiredRole: z.string(),
    createdAt: z.string(),
    expiresAt: z.string(),
})
export type ReleasePendingApproval = z.output<typeof releasePendingApprovalSchema>

export const releaseApprovalsSchema = z.object({
    items: z.array(releasePendingApprovalSchema),
    notChecked: z.array(z.enum(['approvals', 'services', 'users'])),
    generatedAt: z.string(),
})
export type ReleaseApprovals = z.output<typeof releaseApprovalsSchema>

const releaseApprovalsOps = standard.zod(releaseApprovalsSchema, 'releaseApprovals')

export const releaseApprovalsContract = releaseApprovalsOps
    .list()
    .path('/releases/approvals')
    .input(z.object({}).optional())
    .output(releaseApprovalsSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

// ── Previews ────────────────────────────────────────────────────────────────

export const releasePreviewSchema = z.object({
    id: z.string(),
    host: z.string(),
    projectId: z.string(),
    projectName: z.string().nullable(),
    serviceName: z.string(),
    releaseId: z.string(),
    /** The runtime state of the release that backs the preview. */
    releaseStatus: z.string(),
    provisioning: z.enum(['provisioning', 'ready', 'failed']),
    provisioningError: z.string().nullable(),
    isActive: z.boolean(),
    webhookTriggered: z.boolean(),
    expiresAt: z.string().nullable(),
    pullRequestUrl: z.string().nullable(),
    branch: z.string().nullable(),
    createdAt: z.string(),
})
export type ReleasePreview = z.output<typeof releasePreviewSchema>

export const releasePreviewListSchema = z.object({
    items: z.array(releasePreviewSchema),
    /** `projects`: the project list failed. `previews`: some projects' previews could not be read. */
    notChecked: z.array(z.enum(['projects', 'previews'])),
    /** How many projects' previews could not be read (0 when none failed). */
    unreadProjects: z.number(),
    generatedAt: z.string(),
})
export type ReleasePreviewList = z.output<typeof releasePreviewListSchema>

const releasePreviewListOps = standard.zod(releasePreviewListSchema, 'releasePreviewList')

export const releasePreviewListContract = releasePreviewListOps
    .list()
    .path('/releases/previews')
    .input((b) => b.query(z.object({ projectId: z.uuid().optional() }).optional()))
    .output(releasePreviewListSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const releasePreviewResultSchema = z.object({
    id: z.string(),
    expiresAt: z.string().nullable(),
    destroyed: z.boolean(),
    alreadyGone: z.boolean(),
})
export type ReleasePreviewResult = z.output<typeof releasePreviewResultSchema>

const releasePreviewExtendOps = standard.zod(releasePreviewResultSchema, 'releasePreviewExtend')

export const releasePreviewExtendContract = releasePreviewExtendOps
    .create()
    .input((b) =>
        b
            .params((p) => p`/releases/previews/${p('id', z.uuid())}/extend`)
            .body(z.object({ hours: z.number().int().min(1).max(24 * 90).default(24) }).optional())
    )
    .output(releasePreviewResultSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

const releasePreviewDestroyOps = standard.zod(releasePreviewResultSchema, 'releasePreviewDestroy')

/** The dashboard confirms before calling; the fleet service also demands `confirm: true`, which the BFF sets. */
export const releasePreviewDestroyContract = releasePreviewDestroyOps
    .create()
    .input((b) =>
        b
            .params((p) => p`/releases/previews/${p('id', z.uuid())}/destroy`)
            .body(z.object({ reason: z.string().min(1).max(200).optional() }).optional())
    )
    .output(releasePreviewResultSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

// ── Insights (the old Analytics, narrowed to releases) ──────────────────────

export const releaseInsightsRangeSchema = z.enum(['1d', '3d', '7d', '30d', '90d'])

export const releaseInsightTotalsSchema = z.object({
    releases: z.number(),
    rollbacks: z.number(),
    /** `null` when nothing finished in the window: never 0%. */
    successRate: z.number().nullable(),
    /** Mean of the successful releases' durations; `null` when none had one. */
    averageDurationMs: z.number().nullable(),
})
export type ReleaseInsightTotals = z.output<typeof releaseInsightTotalsSchema>

export const releaseInsightsSchema = z.object({
    range: releaseInsightsRangeSchema,
    granularity: z.enum(['hour', 'day']),
    totals: releaseInsightTotalsSchema.nullable(),
    /** The equal-length window before this one; `null` when it could not be read. */
    previous: releaseInsightTotalsSchema.nullable(),
    series: z.array(
        z.object({
            at: z.string(),
            releases: z.number(),
            rollbacks: z.number(),
            successRate: z.number().nullable(),
        })
    ),
    byService: z.array(
        z.object({
            label: z.string(),
            releases: z.number(),
            rollbacks: z.number(),
        })
    ),
    failureReasons: z.array(z.object({ reason: z.string(), count: z.number() })),
    /** `analytics`: identity did not answer, or has no connected source. */
    notChecked: z.array(z.enum(['analytics'])),
    generatedAt: z.string(),
})
export type ReleaseInsights = z.output<typeof releaseInsightsSchema>

const releaseInsightsOps = standard.zod(releaseInsightsSchema, 'releaseInsights')

export const releaseInsightsContract = releaseInsightsOps
    .list()
    .path('/releases/insights')
    .input((b) => b.query(z.object({ range: releaseInsightsRangeSchema.default('7d') })))
    .output(releaseInsightsSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const releasesContract = oc.router({
    list: releaseListContract,
    get: releaseGetContract,
    logs: releaseLogsContract,
    logsDownload: releaseLogsDownloadContract,
    trigger: releaseTriggerContract,
    cancel: releaseCancelContract,
    retry: releaseRetryContract,
    rollback: releaseRollbackContract,
    promote: releasePromoteContract,
    approve: releaseApproveContract,
    reject: releaseRejectContract,
    probe: releaseProbeContract,
    approvals: releaseApprovalsContract,
    previews: releasePreviewListContract,
    previewExtend: releasePreviewExtendContract,
    previewDestroy: releasePreviewDestroyContract,
    insights: releaseInsightsContract,
})
