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
 * derived from the coordinator's status enum, and adds one advisory read
 * (`updates`) over the release channel documents. It says "unavailable" in the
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
 * Plan writes a journal row, begin assigns an operation, apply rolls the tier
 * and rollback marks the run restored. All four are mutations. The BFF refuses
 * any of them without `confirm: true`, so an accidental form submit or a
 * replayed request without the flag cannot start one.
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
 * `unknown` is deliberate for failed and rolled-back runs: the coordinator
 * overwrites the stage with the terminal status, so the console cannot truthfully
 * claim which step was reached.
 */
export const upgradeStepStateSchema = z.enum([
    'pending',
    'active',
    'done',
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

export const upgradeStatusSchema = z.object({
    status: upgradeRunStatusSchema,
    currentVersion: z.string().nullable(),
    targetVersion: z.string().nullable(),
    operationId: z.string().nullable(),
    detail: z.string().nullable(),
    steps: z.array(upgradeStepSchema),
    /** Facts the console must not hide: missing image map, terminal state, no stream. */
    warnings: z.array(z.string()),
    generatedAt: z.string(),
})
export type UpgradeStatus = z.output<typeof upgradeStatusSchema>

export const upgradeImageSchema = z.object({
    key: z.string(),
    ref: z.string(),
})
export type UpgradeImage = z.output<typeof upgradeImageSchema>

export const upgradePlanSchema = z.object({
    planId: z.string(),
    currentVersion: z.string().nullable(),
    targetVersion: z.string(),
    imageSource: z.enum(['registry', 'local-build']),
    /** The map the orchestrator resolved. Empty is a real answer, not an error. */
    images: z.array(upgradeImageSchema),
    steps: z.array(upgradeStepSchema),
    warnings: z.array(z.string()),
    generatedAt: z.string(),
})
export type UpgradePlan = z.output<typeof upgradePlanSchema>

// ─── Update check ───────────────────────────────────────────────────────────

/**
 * The two channels the console offers. They are a product vocabulary, not the
 * release package's storage vocabulary: `beta` selects the release channel the
 * release tooling stores as `next`, and `nightly`/`dev` documents are not
 * offered as a supported upgrade path.
 */
export const upgradeChannelSchema = z.enum(['stable', 'beta'])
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

/**
 * The body every mutation requires. `false` is the default so an omitted field
 * is a refusal rather than an implicit yes; the service also checks it, so the
 * rule survives a caller that bypasses transport validation.
 */
export const upgradeConfirmationSchema = z.object({
    confirm: z.boolean().default(false),
})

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

const statusOps = standard.zod(upgradeStatusSchema, 'upgradeStatus')
const planOps = standard.zod(upgradePlanSchema, 'upgradePlan')
const beginOps = standard.zod(upgradeStatusSchema, 'upgradeBegin')
const applyOps = standard.zod(upgradeStatusSchema, 'upgradeApply')
const rollbackOps = standard.zod(upgradeStatusSchema, 'upgradeRollback')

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
    .input((b) => b.body(upgradeConfirmationSchema))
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
        plan: upgradePlanContract,
        begin: upgradeBeginContract,
        apply: upgradeApplyContract,
        rollback: upgradeRollbackContract,
    })

export type UpgradeContract = typeof upgradeContract
