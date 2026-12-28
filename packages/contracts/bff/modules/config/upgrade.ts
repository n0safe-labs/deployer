import { oc } from '@orpc/contract'
import { openapi } from '@orpc/openapi'
import z from 'zod/v4'

import { standard, standardDomainErrorContracts } from '@deployer/orpc-utils'

/**
 * Platform upgrade — the `/upgrade` console screen.
 *
 * ── WHAT THE ORCHESTRATOR ACTUALLY EXPOSES ─────────────────────────────────
 * The coordinator owns plan, begin, apply, status and rollback. It exposes no
 * channel list, no changelog/release notes, no plan lookup by id and no event
 * stream. This surface proxies those five procedures, adds the ordered steps
 * derived from the coordinator's status enum, one advisory read (`updates`)
 * over the release channel documents, one read-only preflight, and the
 * control plane's own durable run history. It says "unavailable" in the
 * console instead of inventing the rest.
 *
 * ── WHY UPDATE CHECK IS A SEPARATE READ ────────────────────────────────────
 * `updates` reads the release channel documents the deployment already publishes
 * (`DEPLOYER_RELEASE_CHANNEL_INDEX_URLS`, or the single manifest URL). It is an
 * advisory for the console: the actual upgrade path is the CLI, which verifies
 * the signed manifest before changing anything. The BFF therefore reports the
 * source and every warning (no notes, one channel configured, an unreadable
 * document) instead of presenting a checked update as an upgrade decision.
 *
 * ── WHY APPLY TAKES AN OPERATION ID, NOT A VERSION ─────────────────────────
 * `plan` records the target and images the orchestrator itself resolved;
 * `begin` returns the operation id the coordinator issued. Apply forwards that
 * id and nothing else. A client cannot name a version, an image or a new plan
 * at apply time; the coordinator validates the id against its own journal.
 *
 * ── WHY EVERY MUTATION CARRIES `confirm` ────────────────────────────────────
 * Plan writes a journal row, begin takes a platform backup and assigns an
 * operation, apply rolls the tier and rollback marks the run restored. All four
 * are mutations. The BFF refuses any of them without `confirm: true`, so an
 * accidental form submit or a replayed request without the flag cannot start
 * one.
 *
 * ── WHAT THE CONTROL PLANE PERSISTS ────────────────────────────────────────
 * `plan` stores the preflight and the plan in `upgrade_runs`; `begin` stores
 * the verified platform backup id and time before it calls the coordinator.
 * `status` mirrors a CLI-driven run the BFF did not plan, with `channel` and
 * `imageSource` null and a preflight that says none was recorded. The history
 * is the console's answer to "what happened last time" after the coordinator's
 * single-row journal has moved on.
 *
 * Access is platform admin/operator only; the controller enforces it before
 * any of these procedures reach the service.
 */

export const upgradeRunStatusSchema = z.enum([
    'idle',
    'planned',
    'backup_verified',
    'orchestrator_replaced',
    'tier_rolling',
    'agent_rolling',
    'succeeded',
    'rolled_back',
    'failed',
])
export type UpgradeRunStatus = z.output<typeof upgradeRunStatusSchema>

/** The ordered lifecycle the coordinator's status enum represents. */
export const upgradeStepIdSchema = z.enum([
    'planned',
    'backup_verified',
    'orchestrator_replaced',
    'tier_rolling',
    'agent_rolling',
    'succeeded',
])
export type UpgradeStepId = z.output<typeof upgradeStepIdSchema>

/**
 * `failed` is derived from the coordinator's typed detail prefix when it names
 * a known stage. `unknown` is deliberate where the coordinator overwrote the
 * stage with the terminal status and the console cannot truthfully place it;
 * `skipped` is for a step this run deliberately did not take.
 */
export const upgradeStepStateSchema = z.enum([
    'pending',
    'active',
    'done',
    'failed',
    'skipped',
    'unknown',
])
export type UpgradeStepState = z.output<typeof upgradeStepStateSchema>

export const upgradeStepSchema = z.object({
    id: upgradeStepIdSchema,
    label: z.string(),
    state: upgradeStepStateSchema,
    detail: z.string().nullable(),
})
export type UpgradeStep = z.output<typeof upgradeStepSchema>

// ─── Preflight ──────────────────────────────────────────────────────────────

/**
 * The four things that must be true before an upgrade can be applied.
 *
 * The console can prove the first two from what it owns (the orchestrator's
 * running version and the database's migration journal). It cannot read the
 * node's image store or filesystem, so those two are reported `unknown` rather
 * than green: an unknown check is a warning the operator sees, never a claim
 * this screen did not verify.
 */
export const upgradePreflightCheckIdSchema = z.enum([
    'version',
    'migrations',
    'images',
    'disk',
])
export type UpgradePreflightCheckId = z.output<
    typeof upgradePreflightCheckIdSchema
>

export const upgradePreflightOutcomeSchema = z.enum(['ok', 'failed', 'unknown'])
export type UpgradePreflightOutcome = z.output<
    typeof upgradePreflightOutcomeSchema
>

export const upgradePreflightCheckSchema = z.object({
    id: upgradePreflightCheckIdSchema,
    label: z.string(),
    outcome: upgradePreflightOutcomeSchema,
    /** Why this outcome, in the wording the screen shows verbatim. */
    detail: z.string(),
    /** One actionable step, or null when there is nothing the operator can do. */
    fix: z.string().nullable(),
})
export type UpgradePreflightCheck = z.output<typeof upgradePreflightCheckSchema>

/**
 * `ready` means no check FAILED. It does not mean every check passed: a check
 * the control plane cannot perform (`images`, `disk`) stays `unknown`, and the
 * screen says "ready with unknown checks" instead of drawing a green light.
 */
export const upgradePreflightSchema = z.object({
    ready: z.boolean(),
    currentVersion: z.string().nullable(),
    targetVersion: z.string().nullable(),
    checks: z.array(upgradePreflightCheckSchema),
    checkedAt: z.string(),
})
export type UpgradePreflight = z.output<typeof upgradePreflightSchema>

/**
 * One service the coordinator reports as deployed. An old orchestrator omits
 * the list entirely, so `deployedServices` below defaults to empty rather than
 * failing the read.
 */
export const upgradeDeployedServiceSchema = z.object({
    name: z.string(),
    version: z.string(),
    image: z.string(),
})
export type UpgradeDeployedService = z.output<
    typeof upgradeDeployedServiceSchema
>

export const upgradeStatusSchema = z.object({
    status: upgradeRunStatusSchema,
    currentVersion: z.string().nullable(),
    targetVersion: z.string().nullable(),
    /** The version the coordinator reports deployed; null on an old orchestrator. */
    deployedReleaseVersion: z.string().nullable().default(null),
    /** Deployed services, as the coordinator reports them; empty is a real answer. */
    deployedServices: z.array(upgradeDeployedServiceSchema).default([]),
    operationId: z.string().nullable(),
    detail: z.string().nullable(),
    steps: z.array(upgradeStepSchema),
    /** The preflight recorded for this run, or null when none was recorded. */
    preflight: upgradePreflightSchema.nullable(),
    /** The platform backup persisted for this run; null means none is recorded. */
    backupId: z.uuid().nullable(),
    backupVerifiedAt: z.string().nullable(),
    /** Facts the console must not hide: missing image map, terminal state, no stream. */
    warnings: z.array(z.string()),
    generatedAt: z.string(),
})
export type UpgradeStatus = z.output<typeof upgradeStatusSchema>

export const upgradeImageSchema = z.object({
    key: z.string(),
    ref: z.string(),
    /** The image's own version when the orchestrator reports one; null when it does not. */
    version: z.string().nullable().default(null),
})
export type UpgradeImage = z.output<typeof upgradeImageSchema>

/**
 * One service in the coordinator's resolved plan. `currentVersion` and
 * `migration` are nullable because the coordinator may not know a running
 * version and has no migration for most services.
 */
export const upgradePlanServiceSchema = z.object({
    name: z.string(),
    currentVersion: z.string().nullable(),
    targetVersion: z.string(),
    image: z.string(),
    migration: z.string().nullable(),
})
export type UpgradePlanService = z.output<typeof upgradePlanServiceSchema>

export const upgradePlanSchema = z.object({
    planId: z.string(),
    currentVersion: z.string().nullable(),
    targetVersion: z.string(),
    imageSource: z.enum(['registry', 'local-build']),
    /** The map the orchestrator resolved. Empty is a real answer, not an error. */
    images: z.array(upgradeImageSchema),
    /** Resolved per-service plan; empty is a real answer, and an old orchestrator omits it. */
    services: z.array(upgradePlanServiceSchema).default([]),
    steps: z.array(upgradeStepSchema),
    /** The preflight persisted with this plan, or null when it could not be computed. */
    preflight: upgradePreflightSchema.nullable(),
    warnings: z.array(z.string()),
    generatedAt: z.string(),
})
export type UpgradePlan = z.output<typeof upgradePlanSchema>

// ─── Update check ───────────────────────────────────────────────────────────

/**
 * The two channels the console offers.
 *
 * This is a product vocabulary, not the release package's storage vocabulary:
 * `canary` selects the release channel the release tooling stores as `next`
 * (and the legacy `beta` name is accepted and mapped to it). `nightly`/`dev`
 * documents are not offered as a supported upgrade path.
 */
export const upgradeChannelSchema = z.enum(['stable', 'canary'])
export type UpgradeChannel = z.output<typeof upgradeChannelSchema>

/** One release on a channel, as the channel document and manifest describe it. */
export const upgradeReleaseSchema = z.object({
    version: z.string(),
    channel: upgradeChannelSchema,
    publishedAt: z.string().nullable(),
    /** Changelog lines from the release document; empty is a real answer. */
    notes: z.array(z.string()),
})
export type UpgradeRelease = z.output<typeof upgradeReleaseSchema>

export const upgradeChannelStateSchema = z.object({
    channel: upgradeChannelSchema,
    /** Newest release on the channel; null when no source or no document. */
    latest: upgradeReleaseSchema.nullable(),
    /** Releases newer than the running version, newest first, bounded by the source. */
    changelog: z.array(upgradeReleaseSchema),
    /** True only when both versions are known and the latest is newer. */
    updateAvailable: z.boolean(),
    /** Why this channel has no answer, when it does not. */
    detail: z.string().nullable(),
})
export type UpgradeChannelState = z.output<typeof upgradeChannelStateSchema>

export const upgradeUpdateSourceSchema = z.enum([
    'channel-index',
    'manifest',
    'unconfigured',
    'unreachable',
    'invalid',
])
export type UpgradeUpdateSource = z.output<typeof upgradeUpdateSourceSchema>

export const upgradeUpdatesSchema = z.object({
    currentVersion: z.string().nullable(),
    channels: z.array(upgradeChannelStateSchema),
    source: upgradeUpdateSourceSchema,
    /** The documents that were read; empty when nothing is configured. */
    sourceUrls: z.array(z.string()),
    warnings: z.array(z.string()),
    checkedAt: z.string(),
})
export type UpgradeUpdates = z.output<typeof upgradeUpdatesSchema>

// ─── Persisted history ──────────────────────────────────────────────────────

/**
 * One run as the control plane recorded it.
 *
 * The orchestrator's journal is the executor's memory (one row, overwritten as
 * the run advances). This is the console's durable history: the preflight that
 * allowed the plan, the steps as they were observed, and the terminal state the
 * executor reported. `channel` and `imageSource` are null for a run observed
 * through status rather than planned here (a CLI-driven upgrade): naming either
 * would be an invention.
 */
export const upgradeRunRecordSchema = z.object({
    id: z.uuid(),
    planId: z.string(),
    operationId: z.string().nullable(),
    status: upgradeRunStatusSchema,
    channel: upgradeChannelSchema.nullable(),
    currentVersion: z.string().nullable(),
    targetVersion: z.string(),
    imageSource: z.enum(['registry', 'local-build']).nullable(),
    preflight: upgradePreflightSchema,
    steps: z.array(upgradeStepSchema),
    /** How many begin/apply this plan has had; a retry increments it. */
    attempts: z.number().int().positive(),
    detail: z.string().nullable(),
    createdBy: z.string().nullable(),
    createdAt: z.string(),
    updatedAt: z.string(),
    /** The verified platform backup for this run, or null when none is recorded. */
    backupId: z.uuid().nullable(),
    backupVerifiedAt: z.string().nullable(),
})
export type UpgradeRunRecord = z.output<typeof upgradeRunRecordSchema>

export const upgradeRunsSchema = z.object({
    runs: z.array(upgradeRunRecordSchema),
})
export type UpgradeRuns = z.output<typeof upgradeRunsSchema>

/**
 * The body every mutation requires. `false` is the default so an omitted field
 * is a refusal rather than an implicit yes; the service also checks it, so the
 * rule survives a caller that bypasses transport validation.
 */
export const upgradeConfirmationSchema = z.object({
    confirm: z.boolean().default(false),
})

/**
 * The channel a console plan is recorded against. It is the screen's label,
 * not an instruction to the orchestrator: the coordinator resolves its own
 * target, and the BFF only persists which channel the operator was looking at.
 */
export const upgradePlanInputSchema = upgradeConfirmationSchema.extend({
    channel: upgradeChannelSchema.default('stable'),
})
export type UpgradePlanInput = z.input<typeof upgradePlanInputSchema>

export const upgradeBeginInputSchema = upgradeConfirmationSchema.extend({
    /** The plan id `upgrade.plan` returned; the coordinator rejects an unknown one. */
    planId: z.string().min(1),
})
export type UpgradeBeginInput = z.input<typeof upgradeBeginInputSchema>

export const upgradeApplyInputSchema = upgradeConfirmationSchema.extend({
    /** The operation id `upgrade.begin` returned. Never a version. */
    operationId: z.string().min(1),
})
export type UpgradeApplyInput = z.input<typeof upgradeApplyInputSchema>

export const upgradeRollbackInputSchema = upgradeConfirmationSchema.extend({
    operationId: z.string().min(1),
})
export type UpgradeRollbackInput = z.input<typeof upgradeRollbackInputSchema>

/**
 * Read-only preflight. POST because it reads release documents and the database
 * before answering, but it has no `confirm`: nothing is recorded, planned or
 * applied by a preflight read.
 */
export const upgradePreflightInputSchema = z.object({
    targetVersion: z.string().min(1).optional(),
    channel: upgradeChannelSchema.default('stable'),
})
export type UpgradePreflightInput = z.input<typeof upgradePreflightInputSchema>

export const upgradeRunsQuerySchema = z.object({
    limit: z.coerce.number().int().min(1).max(50).default(20),
})
export type UpgradeRunsQuery = z.output<typeof upgradeRunsQuerySchema>

const statusOps = standard.zod(upgradeStatusSchema, 'upgradeStatus')
const planOps = standard.zod(upgradePlanSchema, 'upgradePlan')
const beginOps = standard.zod(upgradeStatusSchema, 'upgradeBegin')
const applyOps = standard.zod(upgradeStatusSchema, 'upgradeApply')
const rollbackOps = standard.zod(upgradeStatusSchema, 'upgradeRollback')
const preflightOps = standard.zod(upgradePreflightSchema, 'upgradePreflight')
const runsOps = standard.zod(upgradeRunsSchema, 'upgradeRuns')

export const upgradeStatusContract = statusOps
    .list()
    .path('/status')
    .input(z.object({}))
    .output(upgradeStatusSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/** Record a plan from the target the orchestrator itself was configured with. */
export const upgradePlanContract = planOps
    .create()
    .path('/plan')
    .input((b) => b.body(upgradePlanInputSchema))
    .output(upgradePlanSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const upgradeBeginContract = beginOps
    .create()
    .path('/begin')
    .input((b) => b.body(upgradeBeginInputSchema))
    .output(upgradeStatusSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const upgradeApplyContract = applyOps
    .create()
    .path('/apply')
    .input((b) => b.body(upgradeApplyInputSchema))
    .output(upgradeStatusSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const upgradeRollbackContract = rollbackOps
    .create()
    .path('/rollback')
    .input((b) => b.body(upgradeRollbackInputSchema))
    .output(upgradeStatusSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/** The advisory preflight. It records nothing; `plan` persists its own result. */
export const upgradePreflightContract = preflightOps
    .create()
    .path('/preflight')
    .input((b) => b.body(upgradePreflightInputSchema))
    .output(upgradePreflightSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/** The control plane's durable run history, newest first. */
export const upgradeRunsContract = runsOps
    .list()
    .path('/runs')
    .input((b) => b.query(upgradeRunsQuerySchema))
    .output(upgradeRunsSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

const updatesOps = standard.zod(upgradeUpdatesSchema, 'upgradeUpdates')

/**
 * Read-only: the release documents on disk or over HTTP are advisory. A failure
 * to read them is reported in `warnings`/`source`, not raised as a procedure
 * failure, because the operator can still see the running version and use the
 * CLI's verified upgrade path.
 */
export const upgradeUpdatesContract = updatesOps
    .list()
    .path('/updates')
    .input(z.object({}))
    .output(upgradeUpdatesSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const upgradeContract = oc
    .meta(openapi({ tags: ['Platform upgrade'], prefix: '/upgrade' }))
    .router({
        status: upgradeStatusContract,
        updates: upgradeUpdatesContract,
        preflight: upgradePreflightContract,
        runs: upgradeRunsContract,
        plan: upgradePlanContract,
        begin: upgradeBeginContract,
        apply: upgradeApplyContract,
        rollback: upgradeRollbackContract,
    })

export type UpgradeContract = typeof upgradeContract
