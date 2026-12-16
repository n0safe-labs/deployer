import { oc } from '@orpc/contract'
import z from 'zod/v4'

import {
    deploymentRetryPolicySchema,
    deploymentRetryPolicyUpdateSchema,
    securityScanSeverityCountsSchema,
    securityScanSeveritySchema,
    securityScanStatusSchema,
} from '@deployer/contracts-entities'
import { standard, standardDomainErrorContracts } from '@deployer/orpc-utils'
import {
    releasePolicyRecordSchema,
    releasePolicyWriteSchema,
} from '@deployer/project-contracts'
import { deploymentScaleOutputSchema } from '@deployer/runtime-contracts/modules/deployment/crud'
import { deploymentDryRunResultSchema } from '@deployer/runtime-contracts/modules/deployment/dry-run'
import { deploymentScalePreviewOutputSchema } from '@deployer/runtime-contracts/modules/deployment/scale'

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
    'gitea',
    'bitbucket',
    'git',
    'upload',
    'custom',
])
export type ReleaseSource = z.output<typeof releaseSourceSchema>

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
    /**
     * The console's internal host for this exact deployment. It exists even when
     * the service has no domain or public route, and is only on the private/local
     * lanes. Null until the release has a container.
     */
    accessUrl: z.string().nullable(),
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
    /** Several states at once — the CLI's `--state running` is `queued,building,deploying`. */
    statuses: z.array(releaseStatusSchema).min(1).max(8).optional(),
    environment: z.string().min(1).max(128).optional(),
    serviceId: z.uuid().optional(),
    /** Every release of a project, across its services. */
    projectId: z.uuid().optional(),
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
    service: z
        .object({ id: z.string(), name: z.string().nullable() })
        .nullable(),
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
    /** True when the caller asked for this release. Approval still depends on `canApprove`. */
    requestedByYou: z.boolean(),
    /**
     * The runtime's caller-specific answer: whether THIS caller may approve the
     * request now (role, allow-list, delegation, sole-member self-approval and
     * no recorded vote). Never re-derived by the BFF or the screen.
     */
    canApprove: z.boolean(),
    requiredRole: z.string(),
    /** How many distinct eligible people must approve before the release starts. */
    requiredApprovals: z.number().int().min(1).max(10),
    /** Distinct approvals recorded so far; the gate opens at `requiredApprovals`. */
    approvals: z.number().int().min(0),
    /** True when a rejection settles the gate, whatever the approval count was. */
    rejected: z.boolean(),
    /** True when the runtime lets THIS caller break glass; the BFF only forwards its answer. */
    canBreakGlass: z.boolean(),
    /** Every decision recorded so far, oldest first. Names are resolved server-side. */
    votes: z.array(
        z.object({
            userId: z.string(),
            name: z.string().nullable(),
            decision: z.enum(['approved', 'rejected', 'break_glass']),
            comment: z.string().nullable(),
            decidedAt: z.string(),
        })
    ),
    decidedBy: z.string().nullable(),
    decidedByName: z.string().nullable(),
    decidedAt: z.string().nullable(),
    comment: z.string().nullable(),
    expiresAt: z.string(),
    createdAt: z.string(),
})
export type ReleaseApproval = z.output<typeof releaseApprovalSchema>

/**
 * The weighted ramp a canary/blue-green release is running.
 *
 * It is the runtime's window, shaped for the screen: which step and weight is
 * live, and which controls the runtime would accept. The BFF never infers a
 * control from the status; `canPromote`/`canAbort` are the runtime's answer.
 */
export const releaseCanarySchema = z.object({
    state: z.enum(['ramping', 'promoted', 'aborted']),
    step: z.number().int().min(0),
    totalSteps: z.number().int().min(1),
    /** The new version's share of traffic at this step. */
    weight: z.number().int().min(0).max(100),
    oldWeight: z.number().int().min(0).max(100),
    oldContainerName: z.string(),
    newContainerName: z.string(),
    startedAt: z.string().nullable(),
    updatedAt: z.string().nullable(),
    until: z.string(),
    canPromote: z.boolean(),
    canAbort: z.boolean(),
})
export type ReleaseCanary = z.output<typeof releaseCanarySchema>

export const releaseCanaryResultSchema = z.object({
    id: z.string(),
    action: z.enum(['promote', 'abort']),
    canary: releaseCanarySchema,
})
export type ReleaseCanaryResult = z.output<typeof releaseCanaryResultSchema>

/** The server-side dry-run answer, screen-shaped. It is the runtime's resolver. */
export const releaseDryRunSchema = deploymentDryRunResultSchema
export type ReleaseDryRun = z.output<typeof releaseDryRunSchema>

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
    status: z.enum([
        'pending',
        'in_progress',
        'completed',
        'failed',
        'cancelled',
    ]),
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

/**
 * FEAT-067: the image-scan verdict recorded on a release.
 *
 * Counts and scanner names only — a CVE description is never exposed by this block.
 * `status: 'disabled'` means the sealed policy did not scan; `warning` means the scan
 * could not complete and the policy chose to continue.
 */
export const releaseSecurityScanSchema = z.object({
    status: securityScanStatusSchema,
    /** When the deciding scan ran; null when no scan ran. */
    scannedAt: z.string().nullable(),
    threshold: securityScanSeveritySchema,
    counts: securityScanSeverityCountsSchema,
    totalFindings: z.number().int().nonnegative(),
    /** Names only (`trivy`, `grype`, `dive`). */
    scanners: z.array(z.string()),
    failOnScannerError: z.boolean(),
    /** Why no scan ran, when the verdict is `disabled`. */
    skipReason: z.string().nullable().optional(),
})
export type ReleaseSecurityScan = z.output<typeof releaseSecurityScanSchema>

/**
 * What happened when a failed release tried to restore the previous one. The
 * writer records `completed`, `failed` or `skipped`; the UI renders the status
 * and the target without guessing.
 */
export const releaseAutoRollbackSchema = z.object({
    status: z.enum(['completed', 'failed', 'skipped']),
    attempts: z.number().int().nonnegative(),
    recordedAt: z.string(),
    reason: z.string().nullable(),
    targetDeploymentId: z.string().nullable(),
    containerImage: z.string().nullable(),
    containerName: z.string().nullable(),
})
export type ReleaseAutoRollback = z.output<typeof releaseAutoRollbackSchema>

/**
 * What changed between this release and the previous successful one. The
 * environment is compared by KEY and manifest hash, never by value.
 */
export const releaseComparisonSchema = z.object({
    previousReleaseId: z.string(),
    previousCreatedAt: z.string(),
    commit: z
        .object({
            from: z.string().nullable(),
            to: z.string().nullable(),
            repositoryUrl: z.string().nullable(),
        })
        .nullable(),
    branch: z.object({
        from: z.string().nullable(),
        to: z.string().nullable(),
        changed: z.boolean(),
    }),
    image: z.object({
        from: z.string().nullable(),
        to: z.string().nullable(),
        changed: z.boolean(),
    }),
    planHash: z.object({
        from: z.string().nullable(),
        to: z.string().nullable(),
        changed: z.boolean(),
    }),
    environment: z.object({
        added: z.array(z.string()),
        removed: z.array(z.string()),
        changed: z.array(z.string()),
    }),
})
export type ReleaseComparison = z.output<typeof releaseComparisonSchema>

/**
 * What the BFF can honestly say about the commit a release ran.
 *
 * The runtime stored the commit sha and the repository, never the author: `authorName`
 * stays `null` and `authorKnown` stays `false` rather than inventing a person. `url`
 * is the provider's commit page when the source is a linkable git provider, else `null`
 * — and `reason` says which of those two facts the screen is looking at.
 */
export const releaseCommitMetaSchema = z.object({
    sha: z.string(),
    url: z.string().nullable(),
    authorName: z.string().nullable(),
    authorKnown: z.boolean(),
    reason: z.string(),
})
export type ReleaseCommitMeta = z.output<typeof releaseCommitMetaSchema>

export const releaseDetailSchema = releaseRowSchema.extend({
    image: z.string().nullable(),
    imageDigest: z.string().nullable(),
    repositoryUrl: z.string().nullable(),
    pullRequestNumber: z.number().nullable(),
    domainUrl: z.string().nullable(),
    healthCheckUrl: z.string().nullable(),
    errorMessage: z.string().nullable(),
    etaSeconds: z.number().nullable(),
    /** The running container, so a live panel can read its usage. */
    containerId: z.string().nullable(),
    phases: z.array(releasePhaseSchema),
    approval: releaseApprovalSchema.nullable(),
    /** The live canary/blue-green ramp, when the release is running one. */
    canary: releaseCanarySchema.nullable(),
    /** Older successes of the same service and environment, newest first. */
    rollbackTargets: z.array(releaseRollbackTargetSchema),
    rollbacks: z.array(releaseRollbackEntrySchema),
    verification: releaseVerificationSchema.nullable(),
    /** The image-scan verdict recorded when the release was built; null for a release without one. */
    securityScan: releaseSecurityScanSchema.nullable(),
    /** The automatic restore a failed release attempted, when it attempted one. */
    autoRollback: releaseAutoRollbackSchema.nullable(),
    /** What changed against the previous successful release, when there is one. */
    comparison: releaseComparisonSchema.nullable(),
    /** The recorded commit, linked when the provider allows it; `null` when no commit was stored. */
    commitMeta: releaseCommitMetaSchema.nullable(),
    /** Blocks that could not be read are empty above and named here. */
    notChecked: z.array(
        z.enum([
            'services',
            'projects',
            'approval',
            'rollbackTargets',
            'rollbacks',
        ])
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

/**
 * One release's log as it grows, over SSE.
 *
 * Each event carries its log row id, so the browser resumes with `Last-Event-ID`
 * (`afterId` does the same for a client that reconnects on its own). A log is a
 * stream, not a poll: the page keeps one connection open and appends.
 */
export const releaseLogStreamContract = standard
    .zod(releaseLogLineSchema, 'releaseLogStream')
    .list()
    .path('/releases/:id/logs/stream')
    .input((b) =>
        b
            .params((p) => p`/releases/${p('id', z.uuid())}/logs/stream`)
            .query(
                z.object({
                    level: releaseLogLevelSchema.optional(),
                    phase: z.string().min(1).max(128).optional(),
                    /** Resume after this log row; the SSE `Last-Event-ID` is the same value. */
                    afterId: z.string().min(1).max(64).optional(),
                })
            )
    )
    .output((b) => b.observable(releaseLogLineSchema))
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const releaseLogsFileSchema = z.object({
    filename: z.string(),
    content: z.string(),
    /** True when the file was cut at the download limit: it is not the whole log. */
    truncated: z.boolean(),
})
export type ReleaseLogsFile = z.output<typeof releaseLogsFileSchema>

const releaseLogsFileOps = standard.zod(
    releaseLogsFileSchema,
    'releaseLogsFile'
)

export const releaseLogsDownloadContract = releaseLogsFileOps
    .read({ idFieldName: 'id', idSchema: z.uuid() })
    .input((b) =>
        b.params((p) => p`/releases/run/${p('id', z.uuid())}/logs/download`)
    )
    .output(releaseLogsFileSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

// ── Failure diagnosis (FEAT-097) ────────────────────────────────────────────

/**
 * The deterministic patterns the BFF can name from a failed release.
 *
 * ── WHY THIS IS A CLOSED VOCABULARY ────────────────────────────────────────
 * Diagnosis is advice, not automation: every code below is a pattern that was
 * actually matched in the release's own error, logs or recorded metadata. The
 * BFF never infers a cause from the status alone, and a failure that matches
 * nothing returns an empty list with `note` saying so. Adding a code here is a
 * deliberate decision about what evidence can support.
 */
export const releaseDiagnosisCodeSchema = z.enum([
    'env_missing',
    'image_pull_failed',
    'build_failed',
    'port_mismatch',
    'health_check_failed',
    'oom_killed',
    'permission_denied',
    'disk_full',
    'pre_deploy_failed',
    'route_failed',
    'scanner_blocked',
    'auto_rollback_completed',
    'auto_rollback_failed',
])
export type ReleaseDiagnosisCode = z.output<typeof releaseDiagnosisCodeSchema>

/** A blocker stops the release; a warning is a probable cause with weaker evidence; info is context. */
export const releaseDiagnosisSeveritySchema = z.enum([
    'blocker',
    'warning',
    'info',
])
export type ReleaseDiagnosisSeverity = z.output<
    typeof releaseDiagnosisSeveritySchema
>

/**
 * One matched snippet. `text` is sanitized and truncated before it leaves the
 * BFF: credentials, environment values and request bodies are removed, never
 * merely hidden in the UI.
 */
export const releaseDiagnosisEvidenceSchema = z.object({
    /** Which recorded source the snippet came from. */
    source: z.enum(['error', 'log', 'metadata', 'health']),
    level: releaseLogLevelSchema.nullable(),
    phase: z.string().nullable(),
    step: z.string().nullable(),
    stage: z.string().nullable(),
    text: z.string(),
    at: z.string().nullable(),
})
export type ReleaseDiagnosisEvidence = z.output<
    typeof releaseDiagnosisEvidenceSchema
>

export const releaseDiagnosisFindingSchema = z.object({
    code: releaseDiagnosisCodeSchema,
    title: z.string(),
    severity: releaseDiagnosisSeveritySchema,
    /** One sentence: what the matched evidence supports, never more. */
    cause: z.string(),
    /** The snippets that matched this rule. A finding with no evidence is never emitted. */
    evidence: z.array(releaseDiagnosisEvidenceSchema).min(1).max(3),
    /** Concrete things a person can do next; the release is not retried automatically. */
    nextActions: z.array(z.string()).min(2).max(4),
})
export type ReleaseDiagnosisFinding = z.output<
    typeof releaseDiagnosisFindingSchema
>

export const releaseDiagnosisSchema = z.object({
    releaseId: z.string(),
    status: releaseStatusSchema,
    /** Ordered most severe first, then by how specific the pattern is. */
    findings: z.array(releaseDiagnosisFindingSchema).max(6),
    /** `null` when a pattern matched; an honest sentence when none did. */
    note: z.string().nullable(),
    /** How many of the newest log lines were inspected. */
    scannedLines: z.number().int().min(0),
    /** True when the release has more log lines than the diagnosis inspected. */
    logsTruncated: z.boolean(),
    generatedAt: z.string(),
})
export type ReleaseDiagnosis = z.output<typeof releaseDiagnosisSchema>

const releaseDiagnoseOps = standard.zod(
    releaseDiagnosisSchema,
    'releaseDiagnose'
)

/**
 * Read-only: diagnose why a release failed from its error, recent logs and
 * recorded metadata. It never retries, rolls back or changes the release.
 */
export const releaseDiagnoseContract = releaseDiagnoseOps
    .read({ idFieldName: 'id', idSchema: z.uuid() })
    .input((b) =>
        b.params((p) => p`/releases/run/${p('id', z.uuid())}/diagnosis`)
    )
    .output(releaseDiagnosisSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

// ── Dry-run ─────────────────────────────────────────────────────────────────

const releaseDryRunOps = standard.zod(releaseDryRunSchema, 'releaseDryRun')

/**
 * Resolve what a release WOULD do: source ref, image digest, masked environment,
 * ports, routes, approval/freeze/scan verdicts and the config diff against the
 * live release. Read-only — the runtime writes nothing.
 */
export const releaseDryRunContract = releaseDryRunOps
    .create()
    .path('/releases/dry-run')
    .input((b) =>
        b.body(
            z.object({
                serviceId: z.uuid(),
                environmentId: z.uuid().optional(),
                branch: z.string().trim().min(1).max(255).optional(),
                commitSha: z.string().trim().min(4).max(64).optional(),
                tag: z.string().trim().min(1).max(255).optional(),
            })
        )
    )
    .output(releaseDryRunSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

// ── Start ───────────────────────────────────────────────────────────────────

export const releaseTriggerInputSchema = z.object({
    serviceId: z.uuid(),
    /**
     * The environment to release into (a project environment's id).
     *
     * REQUIRED, deliberately. The runtime resolves the target environment before
     * it queues anything and rejects a trigger that names none (`deployment.service.ts`
     * `requireEnvironmentReferenceOf`). The old comment claimed an omitted value meant
     * `production`; it did not, and the bulk-redeploy action sent exactly that omission.
     * Every caller — dashboard row/bulk actions, CLI, MCP — resolves the service's
     * environment first; there is no implicit production.
     */
    environmentId: z.uuid(),
    /** Git services only: release this branch instead of the one saved on the service. */
    branch: z.string().trim().min(1).max(255).optional(),
    /** Git services only: release this commit (full or short sha) instead of the branch head. */
    commitSha: z.string().trim().min(4).max(64).optional(),
    /**
     * Git services only: release this tag. The checkout fetches the ref by name, so no
     * commit lookup is needed; a tag deploy is the same path as a branch deploy.
     */
    tag: z.string().trim().min(1).max(255).optional(),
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

const releaseTriggerOps = standard.zod(
    releaseTriggerResultSchema,
    'releaseTrigger'
)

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

const releaseCancelOps = standard.zod(
    releaseCancelResultSchema,
    'releaseCancel'
)

export const releaseCancelContract = releaseCancelOps
    .create()
    .input((b) =>
        b
            .params((p) => p`/releases/run/${p('id', z.uuid())}/cancel`)
            .body(
                z.object({ reason: z.string().max(500).optional() }).optional()
            )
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

// ── Action centre (D01 Feature 3) ───────────────────────────────────────────

/**
 * What would happen if an operator took one action on this release, in the
 * screen's words.
 *
 * Every field is a statement about the runtime's own semantics, verified
 * against `cancelDeploymentRun`, `retryDeployment` and `rollbackDeployment`
 * in the runtime service — not a promise the BFF invents:
 *
 * - `stops`: work the action interrupts (cancel only).
 * - `stays`: what keeps serving untouched while the action runs.
 * - `reuses`: what the new deployment is built from (retry only).
 * - `becomesLive`: what serves afterwards (rollback only; names the target).
 * - `neverRestores`: what a rollback does NOT bring back — data written
 *   since the target, and configuration/secret values changed since then
 *   (the rollback resolves both when it runs).
 *
 * `consequence` is present only when the action is available. An unavailable
 * action carries `refusalReason` instead, so the screen shows a sentence,
 * never an unexplained disabled button.
 */
export const releaseActionConsequenceSchema = z.object({
    summary: z.string(),
    stops: z.array(z.string()).optional(),
    stays: z.array(z.string()).optional(),
    reuses: z.string().optional(),
    becomesLive: z.string().optional(),
    neverRestores: z.array(z.string()).optional(),
})
export type ReleaseActionConsequence = z.output<
    typeof releaseActionConsequenceSchema
>

export const releaseActionAvailabilitySchema = z.object({
    available: z.boolean(),
    /** The verbatim-grade sentence shown when the action is not offered; `null` when it is. */
    refusalReason: z.string().nullable(),
    /** What the action would do, present only when `available`. */
    consequence: releaseActionConsequenceSchema.nullable(),
})
export type ReleaseActionAvailability = z.output<
    typeof releaseActionAvailabilitySchema
>

/**
 * Per-action availability for one release, computed server-side from the
 * facts the release read already gathers (status, approval state, rollback
 * targets) plus the passport's sealed-manifest integrity. A fact that could
 * not be read makes the action that depends on it unavailable with that
 * reason stated — the centre never guesses an action is available.
 *
 * The actions themselves stay on their existing procedures (`cancel`,
 * `retry`, `rollback` above); this read adds no second apply path. The
 * runtime still decides on the write, and its typed refusal reaches the
 * caller unchanged if it disagrees.
 */
export const releaseActionCentreSchema = z.object({
    releaseId: z.string(),
    serviceId: z.string(),
    status: releaseStatusSchema,
    cancel: releaseActionAvailabilitySchema,
    retry: releaseActionAvailabilitySchema,
    rollback: releaseActionAvailabilitySchema,
    generatedAt: z.string(),
})
export type ReleaseActionCentre = z.output<typeof releaseActionCentreSchema>

const releaseActionCentreOps = standard.zod(
    releaseActionCentreSchema,
    'releaseActionCentre'
)

export const bffReleaseActionCentreContract = releaseActionCentreOps
    .read({ idFieldName: 'id', idSchema: z.uuid() })
    .input((b) =>
        b.params((p) => p`/releases/run/${p('id', z.uuid())}/actions`)
    )
    .output(releaseActionCentreSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

// ── Replica scale (D01 Feature 2, BFF half) ─────────────────────────────────

/**
 * The runtime's scale-preview answer, forwarded unchanged. The BFF computes
 * no guardrail of its own: bounds, ceiling, quota, capacity and the
 * scale-to-zero verdict are the runtime's, judged by the same evaluator the
 * apply path uses, so preview and apply cannot disagree.
 */
export const releaseScalePreviewSchema = deploymentScalePreviewOutputSchema
export type ReleaseScalePreview = z.output<typeof releaseScalePreviewSchema>

export const releaseScaleInputSchema = z.object({
    replicas: z.number().int().min(0).max(100),
})
export type ReleaseScaleInput = z.input<typeof releaseScaleInputSchema>

const releaseScalePreviewOps = standard.zod(
    releaseScalePreviewSchema,
    'releaseScalePreview'
)

/**
 * POST (like the runtime's preview) because the target count travels in the
 * body; the procedure is read-only — it proves read access in the runtime
 * and writes nothing.
 */
export const bffReleaseScalePreviewContract = releaseScalePreviewOps
    .create()
    .input((b) =>
        b
            .params(
                (p) =>
                    p`/releases/service/${p('serviceId', z.uuid())}/scale-preview`
            )
            .body(releaseScaleInputSchema)
    )
    .output(releaseScalePreviewSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/**
 * The runtime's scale answer plus whether the manual scale was recorded on
 * the deployment row (`metadata.manualScaling`, written after the engine
 * write). `null` until the runtime contract reports it: not recorded and
 * not reported are different facts and are kept apart.
 */
export const releaseScaleApplyResultSchema = deploymentScaleOutputSchema.extend(
    {
        auditRecorded: z.boolean().nullable(),
    }
)
export type ReleaseScaleApplyResult = z.output<
    typeof releaseScaleApplyResultSchema
>

const releaseScaleApplyOps = standard.zod(
    releaseScaleApplyResultSchema,
    'releaseScaleApply'
)

/** Apply a replica count the preview allowed. The runtime proves write access and re-judges every guardrail. */
export const bffReleaseScaleApplyContract = releaseScaleApplyOps
    .create()
    .input((b) =>
        b
            .params(
                (p) => p`/releases/service/${p('serviceId', z.uuid())}/scale`
            )
            .body(releaseScaleInputSchema)
    )
    .output(releaseScaleApplyResultSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

// ── Deployment passport (sealed manifest + replay) ──────────────────────────

/**
 * One step in a deployment's passport timeline.
 *
 * The runtime records WHAT happened (`kind`), when, and — when it knows — whether it
 * went well (`tone`). The screen never infers a failure from the absence of a tone:
 * `info` means "recorded, no verdict", not "fine".
 */
export const releasePassportTimelineEntrySchema = z.object({
    at: z.string(),
    kind: z.string(),
    title: z.string(),
    detail: z.string().nullable(),
    tone: z.enum(['info', 'success', 'warning', 'error']),
})
export type ReleasePassportTimelineEntry = z.output<
    typeof releasePassportTimelineEntrySchema
>

/**
 * The sealed manifest the deployment ran, as the passport shows it.
 *
 * `integrity` is the one place a manifest problem is stated: `verified` only when the
 * runtime verified the seal; `missing`/`tampered`/`foreign` when it refused it. The
 * facts below stay `null` when they were not recorded — never a placeholder digest.
 */
export const releasePassportManifestSchema = z.object({
    id: z.string(),
    integrity: z.enum(['verified', 'missing', 'tampered', 'foreign']),
    integrityHash: z.string().nullable(),
    sealedAt: z.string().nullable(),
    imageRef: z.string().nullable(),
    imageDigest: z.string().nullable(),
    sourceType: z.string().nullable(),
    sourceRef: z.string().nullable(),
    configHash: z.string().nullable(),
    planHash: z.string().nullable(),
    scanVerdict: z.string().nullable(),
    /** The operator who sealed it, when identity could name them. */
    actorName: z.string().nullable(),
    /** The system actor when no person sealed it (`schedule:<id>`, `image-auto-update`). */
    systemActor: z.string().nullable(),
    /** A one-line rendering of the runner options the seal recorded. */
    runnerSummary: z.string().nullable(),
})
export type ReleasePassportManifest = z.output<
    typeof releasePassportManifestSchema
>

/** Why the runtime would not hand over the sealed manifest, in its own words. */
export const releasePassportRefusalSchema = z.object({
    code: z.enum(['manifest_missing', 'manifest_tampered', 'manifest_foreign']),
    reason: z.string(),
})
export type ReleasePassportRefusal = z.output<
    typeof releasePassportRefusalSchema
>

/** The compiler plan the release was built from, as far as the seal recorded it. */
export const releasePassportPlanSchema = z.object({
    planHash: z.string().nullable(),
    builder: z.string().nullable(),
    runner: z.string().nullable(),
})
export type ReleasePassportPlan = z.output<typeof releasePassportPlanSchema>

export const releasePassportAttemptSchema = z.object({
    attempt: z.number().int(),
    status: z.string(),
    workerId: z.string().nullable(),
    startedAt: z.string().nullable(),
    completedAt: z.string().nullable(),
    error: z.string().nullable(),
})
export type ReleasePassportAttempt = z.output<
    typeof releasePassportAttemptSchema
>

/**
 * One deployment's passport: the sealed record, its timeline, and what changed.
 *
 * `degraded` names the blocks that could not be read. A refusal leaves `manifest` null
 * AND says `manifest` here, so the screen can show "not checked" instead of a blank
 * that looks like "nothing was sealed". Approval, scan and comparison are the release
 * detail's own shapes, passed through unchanged — this screen never re-derives them.
 */
export const releasePassportSchema = z.object({
    releaseId: z.string(),
    serviceId: z.string(),
    environment: z.string(),
    status: releaseStatusSchema,
    manifest: releasePassportManifestSchema.nullable(),
    refusal: releasePassportRefusalSchema.nullable(),
    plan: releasePassportPlanSchema.nullable(),
    approval: releaseApprovalSchema.nullable(),
    scan: releaseSecurityScanSchema.nullable(),
    attempts: z.array(releasePassportAttemptSchema),
    timeline: z.array(releasePassportTimelineEntrySchema),
    comparison: releaseComparisonSchema.nullable(),
    /** The deployment this one replayed, when it is a replay of an earlier release. */
    replayOfReleaseId: z.string().nullable(),
    /** Blocks that could not be read; their section is empty above and named here. */
    degraded: z.array(z.string()),
    generatedAt: z.string(),
})
export type ReleasePassport = z.output<typeof releasePassportSchema>

const releasePassportOps = standard.zod(
    releasePassportSchema,
    'releasePassport'
)

/** Read-only: the sealed manifest, its timeline, attempts and the comparison. */
export const releasePassportContract = releasePassportOps
    .read({ idFieldName: 'id', idSchema: z.uuid() })
    .input((b) =>
        b.params((p) => p`/releases/run/${p('id', z.uuid())}/passport`)
    )
    .output(releasePassportSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

const releaseReplayOps = standard.zod(releaseStartedSchema, 'releaseReplay')

/**
 * Replay a release from its sealed manifest. Nothing is rebuilt: the runtime copies
 * the sealed plan and queues it again. The runtime decides whether this caller may.
 */
export const releaseReplayContract = releaseReplayOps
    .create()
    .input((b) =>
        b
            .params((p) => p`/releases/run/${p('id', z.uuid())}/replay`)
            .body(
                z.object({ reason: z.string().max(500).optional() }).optional()
            )
    )
    .output(releaseStartedSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

const releaseRollbackFromManifestOps = standard.zod(
    releaseStartedSchema,
    'releaseRollbackFromManifest'
)

/**
 * Restore one named, sealed manifest of this release's service. The manifest id is the
 * authority; the runtime refuses a manifest it did not seal for that service.
 */
export const releaseRollbackFromManifestContract =
    releaseRollbackFromManifestOps
        .create()
        .input((b) =>
            b
                .params(
                    (p) =>
                        p`/releases/run/${p('id', z.uuid())}/rollback-from-manifest`
                )
                .body(
                    z.object({
                        manifestId: z.uuid(),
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

// ── Deployment depth (E04): timeline, comparison, redeploy-from-source ─────

/**
 * One node-step in a release's timeline.
 *
 * The runtime records what its rows prove stage by stage; a stage with no proving
 * row is `not_recorded` with the reason in `detail`, never interpolated. `skipped`
 * is for a stage the release's path does not take at all.
 */
export const releaseStageKeySchema = z.enum([
    'queued',
    'source_pulled',
    'built',
    'scheduled',
    'started',
    'health_checked',
    'promoted',
])
export type ReleaseStageKey = z.output<typeof releaseStageKeySchema>

export const releaseTimelineStageSchema = z.object({
    key: releaseStageKeySchema,
    label: z.string(),
    state: z.enum(['recorded', 'not_recorded', 'skipped']),
    startedAt: z.string().nullable(),
    endedAt: z.string().nullable(),
    durationMs: z.number().int().nonnegative().nullable(),
    evidence: z.array(z.string()),
    detail: z.string().nullable(),
})
export type ReleaseTimelineStage = z.output<typeof releaseTimelineStageSchema>

export const releaseTimelineSchema = z.object({
    releaseId: z.string(),
    serviceId: z.string(),
    environment: z.string(),
    environmentId: z.string().nullable(),
    status: releaseStatusSchema,
    commit: z.string().nullable(),
    createdAt: z.string(),
    completedAt: z.string().nullable(),
    wallClockMs: z.number().int().nullable(),
    stages: z.array(releaseTimelineStageSchema),
    recordedStages: z.number().int(),
    unrecordedStages: z.number().int(),
    generatedAt: z.string(),
})
export type ReleaseTimeline = z.output<typeof releaseTimelineSchema>

export const releaseTimelineComparisonStageSchema = z.object({
    key: releaseStageKeySchema,
    label: z.string(),
    leftDurationMs: z.number().int().nonnegative().nullable(),
    rightDurationMs: z.number().int().nonnegative().nullable(),
    /** `right − left`; `null` unless both durations were recorded. */
    deltaMs: z.number().int().nullable(),
    state: z.enum(['both_recorded', 'one_recorded', 'not_recorded']),
})
export type ReleaseTimelineComparisonStage = z.output<
    typeof releaseTimelineComparisonStageSchema
>

export const releaseTimelineComparisonSchema = z.object({
    serviceId: z.string(),
    left: releaseTimelineSchema,
    right: releaseTimelineSchema,
    stages: z.array(releaseTimelineComparisonStageSchema),
    wallClockDeltaMs: z.number().int().nullable(),
    generatedAt: z.string(),
})
export type ReleaseTimelineComparison = z.output<
    typeof releaseTimelineComparisonSchema
>

const releaseTimelineOps = standard.zod(
    releaseTimelineSchema,
    'releaseTimeline'
)

/** The node-step timeline of one release: what the runtime rows prove, stage by stage. */
export const releaseTimelineContract = releaseTimelineOps
    .read({ idFieldName: 'id', idSchema: z.uuid() })
    .input((b) =>
        b.params((p) => p`/releases/run/${p('id', z.uuid())}/timeline`)
    )
    .output(releaseTimelineSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

const releaseTimelineCompareOps = standard.zod(
    releaseTimelineComparisonSchema,
    'releaseTimelineCompare'
)

/** Two releases of one service, stage by stage (`deltaMs` = right − left). */
export const releaseTimelineCompareContract = releaseTimelineCompareOps
    .read({ idFieldName: 'id', idSchema: z.uuid() })
    .input((b) =>
        b.params(
            (p) =>
                p`/releases/run/${p('id', z.uuid())}/compare/${p('otherId', z.uuid())}`
        )
    )
    .output(releaseTimelineComparisonSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const releaseRedeployBlockedSchema = z.object({
    code: z.enum([
        'source_unavailable',
        'status_running',
        'environment_paused',
    ]),
    reason: z.string(),
})
export type ReleaseRedeployBlocked = z.output<
    typeof releaseRedeployBlockedSchema
>

/**
 * What a redeploy from the recorded source would reuse and rebuild — or why it
 * refuses. A redeploy re-runs the recorded commit, not the branch head, while the
 * saved service configuration is reused as it stands today.
 */
export const releaseRedeployPlanSchema = z.object({
    releaseId: z.string(),
    serviceId: z.string(),
    environment: z.string(),
    environmentId: z.string().nullable(),
    commit: releaseCommitMetaSchema.nullable(),
    blocked: releaseRedeployBlockedSchema.nullable(),
    reused: z.array(z.string()),
    rebuilt: z.array(z.string()),
    generatedAt: z.string(),
})
export type ReleaseRedeployPlan = z.output<typeof releaseRedeployPlanSchema>

const releaseRedeployPlanOps = standard.zod(
    releaseRedeployPlanSchema,
    'releaseRedeployPlan'
)

/** Read-only: what a redeploy-from-source of this release would reuse, rebuild, or why it refuses. */
export const releaseRedeployPlanContract = releaseRedeployPlanOps
    .read({ idFieldName: 'id', idSchema: z.uuid() })
    .input((b) =>
        b.params((p) => p`/releases/run/${p('id', z.uuid())}/redeploy`)
    )
    .output(releaseRedeployPlanSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/** A redeploy that was queued: the new release, plus what it reused and rebuilt. */
export const releaseRedeployResultSchema = releaseStartedSchema.extend({
    reused: z.array(z.string()),
    rebuilt: z.array(z.string()),
})
export type ReleaseRedeployResult = z.output<typeof releaseRedeployResultSchema>

const releaseRedeployOps = standard.zod(
    releaseRedeployResultSchema,
    'releaseRedeploy'
)

/**
 * Queue a fresh release from the recorded source (the pinned commit or the stored
 * upload) into this release's own environment. The runtime decides whether the
 * source can be replayed; its refusal reaches the caller unchanged.
 */
export const releaseRedeployContract = releaseRedeployOps
    .create()
    .input((b) =>
        b
            .params((p) => p`/releases/run/${p('id', z.uuid())}/redeploy`)
            .body(
                z.object({ reason: z.string().max(500).optional() }).optional()
            )
    )
    .output(releaseRedeployResultSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const releaseDecisionResultSchema = z.object({
    id: z.string(),
    approvalStatus: z.enum(['pending', 'approved', 'rejected', 'expired']),
    releaseStatus: releaseStatusSchema,
})
export type ReleaseDecisionResult = z.output<typeof releaseDecisionResultSchema>

const releaseApproveOps = standard.zod(
    releaseDecisionResultSchema,
    'releaseApprove'
)

export const releaseApproveContract = releaseApproveOps
    .create()
    .input((b) =>
        b
            .params((p) => p`/releases/run/${p('id', z.uuid())}/approve`)
            .body(
                z
                    .object({ comment: z.string().max(2000).optional() })
                    .optional()
            )
    )
    .output(releaseDecisionResultSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

const releaseRejectOps = standard.zod(
    releaseDecisionResultSchema,
    'releaseReject'
)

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

const releaseBreakGlassOps = standard.zod(
    releaseDecisionResultSchema,
    'releaseBreakGlass'
)

/**
 * Break glass: release without the approval gate. The runtime decides who may do it and records
 * the reason; the BFF forwards the caller's credentials and the reason unchanged, and never
 * decides here whether the caller qualifies.
 */
export const releaseBreakGlassContract = releaseBreakGlassOps
    .create()
    .input((b) =>
        b
            .params((p) => p`/releases/run/${p('id', z.uuid())}/break-glass`)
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

const releaseCanaryControlOps = standard.zod(
    releaseCanaryResultSchema,
    'releaseCanary'
)

/** Advance the live canary step, or abort it and leave the previous version serving. */
export const releaseCanaryControlContract = releaseCanaryControlOps
    .create()
    .input((b) =>
        b
            .params((p) => p`/releases/run/${p('id', z.uuid())}/canary`)
            .body(
                z.object({
                    action: z.enum(['promote', 'abort']),
                    reason: z.string().max(500).optional(),
                })
            )
    )
    .output(releaseCanaryResultSchema)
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
    /** The runtime's caller-specific answer: whether this caller may approve it. */
    canApprove: z.boolean(),
    requiredRole: z.string(),
    /** How many distinct eligible people must approve before the release starts. */
    requiredApprovals: z.number().int().min(1).max(10),
    /** Distinct approvals recorded so far. */
    approvals: z.number().int().min(0),
    createdAt: z.string(),
    expiresAt: z.string(),
})
export type ReleasePendingApproval = z.output<
    typeof releasePendingApprovalSchema
>

export const releaseApprovalsSchema = z.object({
    items: z.array(releasePendingApprovalSchema),
    notChecked: z.array(z.enum(['approvals', 'services', 'users'])),
    generatedAt: z.string(),
})
export type ReleaseApprovals = z.output<typeof releaseApprovalsSchema>

const releaseApprovalsOps = standard.zod(
    releaseApprovalsSchema,
    'releaseApprovals'
)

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

const releasePreviewListOps = standard.zod(
    releasePreviewListSchema,
    'releasePreviewList'
)

export const releasePreviewListContract = releasePreviewListOps
    .list()
    .path('/releases/previews')
    .input((b) =>
        b.query(z.object({ projectId: z.uuid().optional() }).optional())
    )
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

const releasePreviewExtendOps = standard.zod(
    releasePreviewResultSchema,
    'releasePreviewExtend'
)

export const releasePreviewExtendContract = releasePreviewExtendOps
    .create()
    .input((b) =>
        b
            .params((p) => p`/releases/previews/${p('id', z.uuid())}/extend`)
            .body(
                z
                    .object({
                        hours: z
                            .number()
                            .int()
                            .min(1)
                            .max(24 * 90)
                            .default(24),
                    })
                    .optional()
            )
    )
    .output(releasePreviewResultSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

const releasePreviewDestroyOps = standard.zod(
    releasePreviewResultSchema,
    'releasePreviewDestroy'
)

/** The dashboard confirms before calling; the fleet service also demands `confirm: true`, which the BFF sets. */
export const releasePreviewDestroyContract = releasePreviewDestroyOps
    .create()
    .input((b) =>
        b
            .params((p) => p`/releases/previews/${p('id', z.uuid())}/destroy`)
            .body(
                z
                    .object({ reason: z.string().min(1).max(200).optional() })
                    .optional()
            )
    )
    .output(releasePreviewResultSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

// ── Insights (the old Analytics, narrowed to releases) ──────────────────────

export const releaseInsightsRangeSchema = z.enum([
    '1d',
    '3d',
    '7d',
    '30d',
    '90d',
])

/**
 * The dimensions a release breakdown can fold on.
 *
 * `service` and `project` come from identity's deployment metrics, which own the
 * series. `environment`, `status` and `day` come from the runtime's window summary,
 * the read that also feeds the marker lane — the event data is the only place those
 * dimensions exist per deployment. The two sources cover the SAME window, computed
 * once per request, so a key can never be counted over a different range than the
 * bars above it.
 */
export const releaseInsightGroupingSchema = z.enum([
    'service',
    'project',
    'environment',
    'status',
    'day',
])
export type ReleaseInsightGrouping = z.infer<
    typeof releaseInsightGroupingSchema
>

export const releaseInsightTotalsSchema = z.object({
    releases: z.number(),
    rollbacks: z.number(),
    /** `null` when nothing finished in the window: never 0%. */
    successRate: z.number().nullable(),
    /** Mean of the successful releases' durations; `null` when none had one. */
    averageDurationMs: z.number().nullable(),
})
export type ReleaseInsightTotals = z.output<typeof releaseInsightTotalsSchema>

/**
 * One deploy or rollback that a marker can sit on.
 *
 * `at` is the event's own creation time; `outcome` is the stored status of the
 * deployment or rollback (never a derived verdict), so a marker can be toned by
 * what actually happened. `label` is the service name the console shows, resolved
 * from the event's `serviceId`; it is the id when the name could not be read.
 */
export const releaseInsightEventSchema = z.object({
    id: z.string(),
    kind: z.enum(['deploy', 'rollback']),
    at: z.string(),
    outcome: z.string(),
    deploymentId: z.string(),
    serviceId: z.string(),
    environment: z.string(),
    label: z.string(),
})
export type ReleaseInsightEvent = z.output<typeof releaseInsightEventSchema>

export const releaseInsightsSchema = z.object({
    range: releaseInsightsRangeSchema,
    granularity: z.enum(['hour', 'day']),
    /** The grouping this answer was folded on; echoed so a stale page cannot mislabel it. */
    grouping: releaseInsightGroupingSchema,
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
    /** Per-key counts for `grouping`. Every key is returned; the page folds the tail. */
    breakdown: z.array(
        z.object({
            key: z.string(),
            label: z.string(),
            releases: z.number(),
            rollbacks: z.number(),
        })
    ),
    /** Every deploy/rollback event in the window, newest first. Empty is a real answer. */
    events: z.array(releaseInsightEventSchema),
    /** True when `events` is the newest slice of a longer lane; the page must say so. */
    eventsTruncated: z.boolean(),
    failureReasons: z.array(
        z.object({ reason: z.string(), count: z.number() })
    ),
    /**
     * `analytics`: identity did not answer, or has no connected source.
     * `events`: the runtime window summary did not answer, so the markers and the
     * environment/status/day breakdown are unknown — not empty.
     */
    notChecked: z.array(z.enum(['analytics', 'events'])),
    generatedAt: z.string(),
})
export type ReleaseInsights = z.output<typeof releaseInsightsSchema>

const releaseInsightsOps = standard.zod(
    releaseInsightsSchema,
    'releaseInsights'
)

export const releaseInsightsContract = releaseInsightsOps
    .list()
    .path('/releases/insights')
    .input((b) =>
        b.query(
            z.object({
                range: releaseInsightsRangeSchema.default('7d'),
                groupBy: releaseInsightGroupingSchema.default('service'),
            })
        )
    )
    .output(releaseInsightsSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/**
 * The current series as CSV, built by the server from the same read the screen shows.
 *
 * ── WHY A PROCEDURE AND NOT A CLIENT-SIDE JOIN ──────────────────────────────
 * The dashboard could serialise the rows it already holds, but then the file and
 * the chart would be two computations of one fact: a rounding or a filter that
 * changed on one side would silently produce a different export. The server that
 * answered the screen answers the export, and the CSV is a formatting of that
 * answer — no second query, no re-derivation.
 */
export const releaseInsightsCsvSchema = z.object({
    filename: z.string(),
    contentType: z.literal('text/csv; charset=utf-8'),
    content: z.string(),
    /** Data rows, excluding the header: the count a caller can show without parsing. */
    rows: z.number().int().min(0),
})
export type ReleaseInsightsCsv = z.output<typeof releaseInsightsCsvSchema>

const releaseInsightsCsvOps = standard.zod(
    releaseInsightsCsvSchema,
    'releaseInsightsCsv'
)

export const releaseInsightsCsvContract = releaseInsightsCsvOps
    .list()
    .path('/releases/insights/csv')
    .input((b) =>
        b.query(z.object({ range: releaseInsightsRangeSchema.default('7d') }))
    )
    .output(releaseInsightsCsvSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

// ── Queue ───────────────────────────────────────────────────────────────────

/**
 * The runtime's deployment queue: what is waiting for a worker, what is running, and the retry
 * policies that govern a retry.
 *
 * ── WHAT THE RUNTIME ACTUALLY SERVES ───────────────────────────────────────
 * `svc-runtime` serves the queue (list, get), the dead-letter list (list, get, replay), the
 * retry-policy catalogue and a read-only concurrency report (`/queue/concurrency`). It offers
 * no concurrency write and no queue-level cancel/retry/promote/evict: cancelling, retrying or
 * promoting a release is a RELEASE action (`releases.cancel`, `releases.retry`,
 * `releases.promote`). Those stay on their own procedures; this screen does not duplicate them.
 *
 * ── WHY `waiting` AND `blocked` ARE BOTH SAID ─────────────────────────────
 * `waiting`, `running` and `blocked` partition the in-flight jobs. A queued job is `waiting`
 * once its `availableAt` has arrived; while that instant is still in the future (a retry
 * backoff) it is `blocked`, so a person knows why a queued job is not moving. The runtime
 * enforces no slot limit, so "blocked" is never invented from one. `waiting` and `blocked`
 * are `null` when the queued page was cut short: the runtime has no count for availability, and
 * a count from a page window is not a platform fact.
 *
 * ── WHY LIMITS ARE NULL ───────────────────────────────────────────────────
 * `null` means the concurrency read did not answer: "not reported", never 0 and never a
 * default. The runtime reports the limits it enforces; there is no write here to fake one.
 *
 * ── WHY RUNNING IS NULLABLE ───────────────────────────────────────────────
 * `counts.running` and `slots.running` are `null` when the claimed or running page could not
 * be read. An unread queue is not an empty one: `0` would say every worker is idle.
 */

export const releaseQueueSourceSchema = z.enum([
    'queue',
    'retryPolicies',
    'services',
    'projects',
])
export type ReleaseQueueSource = z.output<typeof releaseQueueSourceSchema>

export const releaseQueueJobStatusSchema = z.enum([
    'queued',
    'claimed',
    'running',
    'succeeded',
    'failed',
    'cancelled',
])
export type ReleaseQueueJobStatus = z.output<typeof releaseQueueJobStatusSchema>

export const releaseQueueJobTypeSchema = z.enum([
    'deploy',
    'rollback',
    'retry',
    'reconcile',
    'cleanup',
])
export type ReleaseQueueJobType = z.output<typeof releaseQueueJobTypeSchema>

export const releaseQueueJobSchema = z.object({
    id: z.string(),
    type: releaseQueueJobTypeSchema,
    status: releaseQueueJobStatusSchema,
    /** The release this job moves, when the job carries one. */
    releaseId: z.string().nullable(),
    serviceId: z.string().nullable(),
    serviceName: z.string().nullable(),
    projectId: z.string().nullable(),
    projectName: z.string().nullable(),
    environment: z.string().nullable(),
    workerId: z.string().nullable(),
    attempts: z.number().int(),
    maxAttempts: z.number().int(),
    /** When the job is eligible to run; still in the future for a retry backoff. */
    availableAt: z.string(),
    lastHeartbeatAt: z.string().nullable(),
    leaseExpiresAt: z.string().nullable(),
    startedAt: z.string().nullable(),
    completedAt: z.string().nullable(),
    lastError: z.string().nullable(),
    createdAt: z.string(),
})
export type ReleaseQueueJob = z.output<typeof releaseQueueJobSchema>

export const releaseQueueProjectSchema = z.object({
    /** `null` when the job and its service did not name a project. */
    projectId: z.string().nullable(),
    /** `null` when the project could not be read; the id is still shown. */
    name: z.string().nullable(),
    running: z.number().int(),
    waiting: z.number().int(),
    blocked: z.number().int(),
    /** The project's saved concurrency limit, when the runtime reported the project. */
    limit: z.number().int().positive().nullable().optional(),
})
export type ReleaseQueueProject = z.output<typeof releaseQueueProjectSchema>

export const releaseQueuePolicySchema = z.object({
    id: z.string(),
    label: z.string(),
    jobType: releaseQueueJobTypeSchema.nullable(),
    nodeType: z.string().nullable().optional(),
    taskType: z.string().nullable().optional(),
    maxAttempts: z.number().int(),
    strategy: z.enum(['fixed', 'linear', 'exponential', 'exponential_jitter']),
    initialBackoffMs: z.number().int(),
    maxBackoffMs: z.number().int(),
    multiplier: z.number(),
    jitterRatio: z.number(),
    retryableErrorCodes: z.array(z.string()).optional(),
    nonRetryableErrorCodes: z.array(z.string()).optional(),
    enabled: z.boolean(),
    metadata: z.record(z.string(), z.unknown()).nullable().optional(),
    /** The persisted policy's optimistic-concurrency token; null on legacy/fallback rows. */
    revision: z.number().int().min(1).nullable(),
})
export type ReleaseQueuePolicy = z.output<typeof releaseQueuePolicySchema>

export const releaseQueuePolicyWriteInputSchema =
    deploymentRetryPolicyUpdateSchema
export type ReleaseQueuePolicyWriteInput = z.input<
    typeof releaseQueuePolicyWriteInputSchema
>

export const releaseQueuePolicyWriteResultSchema = deploymentRetryPolicySchema
export type ReleaseQueuePolicyWriteResult = z.output<
    typeof releaseQueuePolicyWriteResultSchema
>

const releaseQueueUpdatePolicyOps = standard.zod(
    deploymentRetryPolicySchema,
    'releaseQueuePolicy'
)

export const releaseQueueUpdatePolicyContract = releaseQueueUpdatePolicyOps
    .update({ idFieldName: 'policyId', idSchema: z.string().min(1) })
    .input((b) =>
        b
            .params(
                (p) =>
                    p`/releases/queue/retry-policies/${p('policyId', z.string().min(1))}`
            )
            .body(releaseQueuePolicyWriteInputSchema)
    )
    .output(releaseQueuePolicySchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const releaseQueueSlotsSchema = z.object({
    /** `null` when the concurrency read did not answer. Never 0. */
    globalMax: z.number().int().nullable(),
    /** `null` when the concurrency read did not answer. Never 0. */
    perProject: z.number().int().nullable(),
    /** Claimed and running jobs. `null` when either status page was not read; never 0. */
    running: z.number().int().nullable(),
    /** Queued jobs. `null` when the queued page was not read; never 0. */
    waiting: z.number().int().nullable(),
})
export type ReleaseQueueSlots = z.output<typeof releaseQueueSlotsSchema>

export const releaseQueueSnapshotSchema = z.object({
    jobs: z.array(releaseQueueJobSchema),
    counts: z.object({
        /**
         * Queued jobs whose `availableAt` has arrived. `null` when the queued page was cut
         * short: availability has no server-side count, so it is never estimated from a window.
         */
        waiting: z.number().int().nullable(),
        /**
         * Every claimed or running job (the server's total, not this page). `null` when the
         * queue pages were not read: an unread queue is not an empty one.
         */
        running: z.number().int().nullable(),
        /**
         * Queued jobs whose `availableAt` is still in the future (a retry backoff). `null` when
         * the queued page was cut short, for the same reason as `waiting`.
         */
        blocked: z.number().int().nullable(),
    }),
    slots: releaseQueueSlotsSchema,
    policies: z.array(releaseQueuePolicySchema),
    /** The jobs by project, busiest first; empty when a status page was cut short. */
    projects: z.array(releaseQueueProjectSchema),
    /** Sources that did not answer; their block is empty above. */
    notChecked: z.array(releaseQueueSourceSchema),
    /** Sources this caller may not read; the platform-wide queue is operator-only. */
    denied: z.array(releaseQueueSourceSchema),
    generatedAt: z.string(),
})
export type ReleaseQueueSnapshot = z.output<typeof releaseQueueSnapshotSchema>

const releaseQueueSnapshotOps = standard.zod(
    releaseQueueSnapshotSchema,
    'releaseQueueSnapshot'
)

export const releaseQueueSnapshotContract = releaseQueueSnapshotOps
    .list()
    .path('/releases/queue')
    .input((b) =>
        b.query(
            z.object({
                limit: z.coerce.number().int().min(1).max(200).default(100),
            })
        )
    )
    .output(releaseQueueSnapshotSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

// ── Dead letters ────────────────────────────────────────────────────────────

export const releaseQueueDeadLetterSourceSchema = z.enum([
    'deadLetters',
    'services',
    'projects',
])
export type ReleaseQueueDeadLetterSource = z.output<
    typeof releaseQueueDeadLetterSourceSchema
>

export const releaseQueueDeadLetterReasonSchema = z.enum([
    'max_attempts_exceeded',
    'non_retryable_error',
    'manual_dead_letter',
    'expired',
    'poison_payload',
])
export type ReleaseQueueDeadLetterReason = z.output<
    typeof releaseQueueDeadLetterReasonSchema
>

export const releaseQueueDeadLetterSchema = z.object({
    id: z.string(),
    /** The job whose retries were exhausted (or which was moved by hand). */
    originalJobId: z.string(),
    type: releaseQueueJobTypeSchema,
    reason: releaseQueueDeadLetterReasonSchema,
    releaseId: z.string().nullable(),
    serviceId: z.string().nullable(),
    serviceName: z.string().nullable(),
    projectId: z.string().nullable(),
    projectName: z.string().nullable(),
    environment: z.string().nullable(),
    attempts: z.number().int(),
    maxAttempts: z.number().int(),
    lastError: z.string().nullable(),
    movedAt: z.string(),
    movedBy: z.string().nullable(),
    replayCount: z.number().int(),
    lastReplayAt: z.string().nullable(),
})
export type ReleaseQueueDeadLetter = z.output<
    typeof releaseQueueDeadLetterSchema
>

export const releaseQueueDeadLettersSchema = z.object({
    items: z.array(releaseQueueDeadLetterSchema),
    /** Every dead letter matching the filters, not only this page. */
    total: z.number().int(),
    notChecked: z.array(releaseQueueDeadLetterSourceSchema),
    denied: z.array(releaseQueueDeadLetterSourceSchema),
    generatedAt: z.string(),
})
export type ReleaseQueueDeadLetters = z.output<
    typeof releaseQueueDeadLettersSchema
>

const releaseQueueDeadLettersOps = standard.zod(
    releaseQueueDeadLettersSchema,
    'releaseQueueDeadLetters'
)

export const releaseQueueDeadLettersContract = releaseQueueDeadLettersOps
    .list()
    .path('/releases/queue/dead-letters')
    .input((b) =>
        b.query(
            z.object({
                /** Narrow to one dead-letter reason, or omit for every reason. */
                reason: releaseQueueDeadLetterReasonSchema.optional(),
                /** Narrow to one job type, or omit for every type. */
                type: releaseQueueJobTypeSchema.optional(),
                offset: z.coerce.number().int().min(0).default(0),
                limit: z.coerce.number().int().min(1).max(200).default(100),
            })
        )
    )
    .output(releaseQueueDeadLettersSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const releaseQueueReplayResultSchema = z.object({
    replayed: z.boolean(),
    deadLetterJobId: z.string(),
    /** The new queue job, when the runtime created one. */
    replayJobId: z.string().nullable(),
    replayCount: z.number().int(),
    message: z.string(),
})
export type ReleaseQueueReplayResult = z.output<
    typeof releaseQueueReplayResultSchema
>

const releaseQueueReplayOps = standard.zod(
    releaseQueueReplayResultSchema,
    'releaseQueueReplay'
)

export const releaseQueueReplayDeadLetterContract = releaseQueueReplayOps
    .create()
    .input((b) =>
        b
            .params(
                (p) =>
                    p`/releases/queue/dead-letters/${p('deadLetterJobId', z.uuid())}/replay`
            )
            .body(
                z.object({ reason: z.string().max(500).optional() }).optional()
            )
    )
    .output(releaseQueueReplayResultSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

// ── Release sets ────────────────────────────────────────────────────────────

/**
 * A release set: several services released together, one wave at a time.
 *
 * ── WHY THE SET HAS ITS OWN STATUS ─────────────────────────────────────────
 * A set is not a release: `partial` means some members succeeded while others
 * failed, and no member's status can say that. The runtime owns the waves and
 * their order; the BFF only reshapes them and counts the progress.
 *
 * ── WHY PROGRESS IS COUNTED HERE ───────────────────────────────────────────
 * The screen shows "3 of 5 released" without walking every wave, and the count
 * must agree with the members it renders: both are computed from the same list.
 */

export const releaseSetStatusSchema = z.enum([
    'queued',
    'running',
    'succeeded',
    'failed',
    'partial',
    'cancelled',
])
export type ReleaseSetStatus = z.output<typeof releaseSetStatusSchema>

/** One service in a wave. Names and ids are `null` when the runtime had none to give. */
export const releaseSetMemberSchema = z.object({
    serviceId: z.string(),
    serviceName: z.string().nullable(),
    deploymentId: z.string().nullable(),
    status: releaseStatusSchema,
    error: z.string().nullable(),
})
export type ReleaseSetMember = z.output<typeof releaseSetMemberSchema>

export const releaseSetWaveSchema = z.object({
    index: z.number().int().nonnegative(),
    members: z.array(releaseSetMemberSchema),
})
export type ReleaseSetWave = z.output<typeof releaseSetWaveSchema>

/**
 * `pending` covers every member that has not started (including one parked for
 * approval); `running` is a member that is building or deploying; `succeeded`
 * and `failed` are settled. A cancelled member is counted as failed: it did not
 * release.
 */
export const releaseSetProgressSchema = z.object({
    total: z.number().int().nonnegative(),
    pending: z.number().int().nonnegative(),
    running: z.number().int().nonnegative(),
    succeeded: z.number().int().nonnegative(),
    failed: z.number().int().nonnegative(),
})
export type ReleaseSetProgress = z.output<typeof releaseSetProgressSchema>

export const releaseSetSchema = z.object({
    id: z.string(),
    projectId: z.string(),
    environment: z.string(),
    status: releaseSetStatusSchema,
    /** Oldest wave first, as the runtime ordered them. */
    waves: z.array(releaseSetWaveSchema),
    progress: releaseSetProgressSchema,
    /** The services the caller named, in the order they named them. */
    requestedServiceIds: z.array(z.string()),
    createdAt: z.string(),
    finishedAt: z.string().nullable(),
    /** Sources that could not be read; their block is empty above. */
    notChecked: z.array(z.enum(['runtime', 'services', 'projects'])),
})
export type ReleaseSet = z.output<typeof releaseSetSchema>

/** One row of the release-set list: set-level facts only, never the members. */
export const releaseSetSummarySchema = z.object({
    id: z.string(),
    projectId: z.string(),
    environment: z.string(),
    status: releaseSetStatusSchema,
    serviceCount: z.number().int().nonnegative(),
    createdAt: z.string(),
    finishedAt: z.string().nullable(),
})
export type ReleaseSetSummary = z.output<typeof releaseSetSummarySchema>

export const releaseSetListSchema = z.object({
    items: z.array(releaseSetSummarySchema),
    notChecked: z.array(z.enum(['runtime', 'services'])),
})
export type ReleaseSetList = z.output<typeof releaseSetListSchema>

/**
 * Name either explicit service ids or a group to expand into them; one of the
 * two, never both and never neither. The BFF resolves the group against the
 * project tree and sends ids to the runtime, which has no groups of its own.
 */
export const releaseSetInputSchema = z
    .object({
        serviceIds: z.array(z.uuid()).min(1).max(50).optional(),
        groupId: z.uuid().optional(),
        environment: z.string().trim().min(1).max(128),
        environmentId: z.uuid().optional(),
        /** Repeat a create with the same key and the runtime answers with the same set. */
        idempotencyKey: z.string().trim().min(8).max(200).optional(),
    })
    .refine(
        (value) =>
            (value.serviceIds === undefined) !== (value.groupId === undefined),
        { message: 'Name either serviceIds or groupId, not both.' }
    )
export type ReleaseSetInput = z.output<typeof releaseSetInputSchema>

export const releaseSetListInputSchema = z.object({
    environment: z.string().min(1).max(128).optional(),
    /** Keep the sets whose members include this service. */
    serviceId: z.uuid().optional(),
    limit: z.coerce.number().int().min(1).max(100).default(20),
    offset: z.coerce.number().int().min(0).default(0),
})
export type ReleaseSetListInput = z.input<typeof releaseSetListInputSchema>
export type ReleaseSetListQuery = z.output<typeof releaseSetListInputSchema>

/**
 * What a rollback restored per service. A service that could not be restored is
 * named with its reason; the set-level status says whether any succeeded.
 */
export const releaseSetRollbackResultSchema = z.object({
    releaseSetId: z.string(),
    /**
     * `in_progress` when any rollback deployment has not reached a terminal state.
     * `succeeded` means every named rollback finished successfully — not merely
     * that a rollback deployment was created. The runtime mapper must fill each
     * entry's `status`; an entry without one is treated by the console as
     * "started, not confirmed" rather than as success.
     */
    status: z.enum(['in_progress', 'succeeded', 'partial', 'failed']),
    rolledBack: z.array(
        z.object({
            serviceId: z.string(),
            /** The release that was rolled back. */
            deploymentId: z.string(),
            /** The earlier release it was restored to. */
            targetId: z.string(),
            /** The new release the rollback started. */
            releaseId: z.string(),
            /**
             * The rollback deployment's current state. Absent on an older runtime:
             * the console then says "rollback started" and never claims completion.
             */
            status: z
                .enum([
                    'queued',
                    'awaiting_approval',
                    'running',
                    'succeeded',
                    'failed',
                ])
                .optional(),
        })
    ),
    failed: z.array(
        z.object({
            serviceId: z.string(),
            /** The release that could not be rolled back; `null` when none was created. */
            deploymentId: z.string().nullable(),
            reason: z.string(),
        })
    ),
    message: z.string(),
})
export type ReleaseSetRollbackResult = z.output<
    typeof releaseSetRollbackResultSchema
>

const releaseSetCreateOps = standard.zod(releaseSetSchema, 'releaseSetCreate')

export const releaseSetCreateContract = releaseSetCreateOps
    .create()
    .path('/release-sets')
    .input((b) => b.body(releaseSetInputSchema))
    .output(releaseSetSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

const releaseSetGetOps = standard.zod(releaseSetSchema, 'releaseSetGet')

export const releaseSetGetContract = releaseSetGetOps
    .read({ idFieldName: 'releaseSetId' })
    .input((b) =>
        b.params((p) => p`/release-sets/${p('releaseSetId', z.uuid())}`)
    )
    .output(releaseSetSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

const releaseSetListOps = standard.zod(releaseSetListSchema, 'releaseSetList')

export const releaseSetListContract = releaseSetListOps
    .list()
    .path('/release-sets')
    .input((b) => b.query(releaseSetListInputSchema))
    .output(releaseSetListSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

const releaseSetRollbackOps = standard.zod(
    releaseSetRollbackResultSchema,
    'releaseSetRollback'
)

export const releaseSetRollbackContract = releaseSetRollbackOps
    .create()
    .input((b) =>
        b
            .params(
                (p) => p`/release-sets/${p('releaseSetId', z.uuid())}/rollback`
            )
            .body(
                z.object({ reason: z.string().max(500).optional() }).optional()
            )
    )
    .output(releaseSetRollbackResultSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

// ── Release policy ──────────────────────────────────────────────────────────

/**
 * The release-policy read/write pair for the service wizard.
 *
 * The project service owns the stored policy (`manifest.releasePolicy.read/write`); this
 * is the screen-shaped door beside the release list. The BFF resolves the pair to the
 * service's project and forwards, so the browser never guesses the project id.
 *
 * The policy shape is the project contract's own (`releasePolicyRecordSchema`): the
 * schedule fields (`schedule`, `timezone`, `catchUp`) are part of it, so the wizard's
 * schedule mode has one server model to save and read back.
 */
const releasePolicyOps = standard.zod(
    releasePolicyRecordSchema,
    'releasePolicy'
)

const releasePolicyParamsSchema = z.object({
    projectId: z.uuid(),
    serviceId: z.uuid(),
})

export type ReleasePolicyRecord = z.output<typeof releasePolicyRecordSchema>
export type ReleasePolicyWriteInput = z.input<typeof releasePolicyWriteSchema>

export const releasePolicyReadContract = releasePolicyOps
    .read()
    .summary('Read a service release policy (secrets redacted)')
    .path('/releases/policy/{projectId}/{serviceId}')
    .input((b) => b.params(releasePolicyParamsSchema))
    .output(releasePolicyRecordSchema)
    .tags('Releases')
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const releasePolicyWriteContract = releasePolicyOps
    .update()
    .summary('Replace a service release policy (version-guarded)')
    .path('/releases/policy/{projectId}/{serviceId}')
    .input((b) =>
        b.params(releasePolicyParamsSchema).body(releasePolicyWriteSchema)
    )
    .output(releasePolicyRecordSchema)
    .tags('Releases')
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const releasesContract = oc.router({
    list: releaseListContract,
    get: releaseGetContract,
    logs: releaseLogsContract,
    logStream: releaseLogStreamContract,
    logsDownload: releaseLogsDownloadContract,
    diagnose: releaseDiagnoseContract,
    trigger: releaseTriggerContract,
    dryRun: releaseDryRunContract,
    cancel: releaseCancelContract,
    retry: releaseRetryContract,
    rollback: releaseRollbackContract,
    actionCentre: bffReleaseActionCentreContract,
    scalePreview: bffReleaseScalePreviewContract,
    scaleApply: bffReleaseScaleApplyContract,
    replay: releaseReplayContract,
    rollbackFromManifest: releaseRollbackFromManifestContract,
    passport: releasePassportContract,
    timeline: releaseTimelineContract,
    timelineCompare: releaseTimelineCompareContract,
    redeployPlan: releaseRedeployPlanContract,
    redeploy: releaseRedeployContract,
    promote: releasePromoteContract,
    approve: releaseApproveContract,
    reject: releaseRejectContract,
    breakGlass: releaseBreakGlassContract,
    probe: releaseProbeContract,
    canary: releaseCanaryControlContract,
    approvals: releaseApprovalsContract,
    previews: releasePreviewListContract,
    previewExtend: releasePreviewExtendContract,
    previewDestroy: releasePreviewDestroyContract,
    insights: releaseInsightsContract,
    insightsCsv: releaseInsightsCsvContract,
    queueSnapshot: releaseQueueSnapshotContract,
    queueUpdateRetryPolicy: releaseQueueUpdatePolicyContract,
    queueDeadLetters: releaseQueueDeadLettersContract,
    queueReplayDeadLetter: releaseQueueReplayDeadLetterContract,
    createSet: releaseSetCreateContract,
    getSet: releaseSetGetContract,
    listSets: releaseSetListContract,
    rollbackSet: releaseSetRollbackContract,
    policy: oc.router({
        read: releasePolicyReadContract,
        write: releasePolicyWriteContract,
    }),
})
