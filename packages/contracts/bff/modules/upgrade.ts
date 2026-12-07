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
 * stream. This surface therefore proxies exactly those five procedures, adds
 * the ordered steps derived from the coordinator's status enum, and says
 * "unavailable" in the console instead of inventing the rest.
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

export const upgradeContract = oc
    .meta(openapi({ tags: ['Platform upgrade'], prefix: '/upgrade' }))
    .router({
        status: upgradeStatusContract,
        plan: upgradePlanContract,
        begin: upgradeBeginContract,
        apply: upgradeApplyContract,
        rollback: upgradeRollbackContract,
    })

export type UpgradeContract = typeof upgradeContract
