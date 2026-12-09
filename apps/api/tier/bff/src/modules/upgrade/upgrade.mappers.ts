import type {
    UpgradePlan,
    UpgradeRunStatus,
    UpgradeStep,
    UpgradeStatus,
} from '@deployer/bff-contracts'
import type {
    orchestratorUpgradePlanContract,
    orchestratorUpgradeStatusSchema,
} from '@deployer/orchestrator-contracts'

import type { z } from 'zod/v4'

type OrchestratorUpgradeStatus = z.output<
    typeof orchestratorUpgradeStatusSchema
>
type OrchestratorUpgradePlan = z.output<typeof orchestratorUpgradePlanContract>

/**
 * The coordinator's status enum, in the order the work happens. `idle`,
 * `failed` and `rolled_back` are not steps: they are the absence of a run or a
 * terminal outcome over one.
 */
const STEPS = [
    { id: 'planned', label: 'Plan recorded' },
    {
        id: 'backup_verified',
        label: 'Pre-upgrade backup verified',
    },
    {
        id: 'orchestrator_replaced',
        label: 'Orchestrator running the target release',
    },
    { id: 'tier_rolling', label: 'Tier converged onto the target images' },
    { id: 'agent_rolling', label: 'Node agent rolled' },
    { id: 'succeeded', label: 'Upgrade complete' },
] as const

/**
 * The ordered steps of a run.
 *
 * ── WHY FAILED AND ROLLED-BACK STEPS ARE `unknown` ─────────────────────────
 * The coordinator stores ONE status per run: `fail()` overwrites the stage it
 * reached, and rollback overwrites it with `rolled_back`. It exposes no event
 * history, so marking steps green from the terminal state would be a guess.
 * The console shows the canonical order, says the stage is unknown, and relies
 * on `detail` for the only stage evidence the backend actually kept.
 */
export function upgradeSteps(status: UpgradeRunStatus): UpgradeStep[] {
    if (status === 'idle') {
        return STEPS.map((step) => ({
            ...step,
            state: 'pending' as const,
            detail: null,
        }))
    }

    if (status === 'failed' || status === 'rolled_back') {
        return STEPS.map((step) => ({
            ...step,
            state: 'unknown' as const,
            detail: null,
        }))
    }

    if (status === 'succeeded') {
        return STEPS.map((step) => ({
            ...step,
            state: 'done' as const,
            detail: null,
        }))
    }

    const current = STEPS.findIndex((step) => step.id === status)
    // `planned` is the one checkpoint with no work in flight: the plan is
    // recorded, and begin/backup has not happened yet.
    if (status === 'planned') {
        return STEPS.map((step, index) => ({
            ...step,
            state: index === 0 ? ('done' as const) : ('pending' as const),
            detail: null,
        }))
    }

    // backup_verified and orchestrator_replaced are checkpoints too: their step
    // is done and the next one has not started. The rolling states are the ones
    // with an active step.
    const checkpoint =
        status === 'backup_verified' || status === 'orchestrator_replaced'
    return STEPS.map((step, index) => ({
        ...step,
        state:
            index < current || (checkpoint && index === current)
                ? ('done' as const)
                : index === current
                  ? ('active' as const)
                  : ('pending' as const),
        detail: null,
    }))
}

/** Facts the screen must state rather than smooth over. */
export function upgradeStatusWarnings(
    status: UpgradeRunStatus,
    currentVersion: string | null,
    targetVersion: string | null
): string[] {
    const warnings: string[] = []

    if (status === 'idle') {
        warnings.push('No upgrade run is recorded on this node.')
    }
    if (status === 'failed') {
        warnings.push(
            'The run failed. The coordinator keeps only the terminal status, so the console cannot name the exact step that failed; the detail and the orchestrator logs are the evidence. Retry apply reuses this operation id, so it retries the same plan rather than creating a new one.'
        )
    }
    if (status === 'rolled_back') {
        warnings.push(
            'The run is rolled back. Rollback marks the journal and asks the orchestrator’s current environment to reconverge; it does not restore images by itself. Begin starts a new operation for the same plan, which is the retry path after a rollback.'
        )
    }
    if (status === 'succeeded') {
        warnings.push(
            'The run is terminal. The coordinator treats `succeeded` as complete and will not apply this operation again.'
        )
    }
    if (
        status !== 'idle' &&
        status !== 'succeeded' &&
        status !== 'failed' &&
        status !== 'rolled_back'
    ) {
        warnings.push(
            'The orchestrator exposes no upgrade event stream. This status is a point-in-time read; the console rereads it while the run is in flight and offers Refresh otherwise.'
        )
    }
    if (currentVersion === null) {
        warnings.push('The orchestrator did not report the running version.')
    }
    if (targetVersion === null && status !== 'idle') {
        warnings.push('The orchestrator did not report a target version.')
    }

    return warnings
}

export function toUpgradeStatus(
    status: OrchestratorUpgradeStatus
): UpgradeStatus {
    return {
        status: status.status,
        currentVersion: status.currentVersion,
        targetVersion: status.targetVersion,
        operationId: status.operationId,
        detail: status.detail ?? null,
        steps: upgradeSteps(status.status),
        warnings: upgradeStatusWarnings(
            status.status,
            status.currentVersion,
            status.targetVersion
        ),
        generatedAt: new Date().toISOString(),
    }
}

/**
 * A plan is rendered with every step pending: the coordinator has recorded the
 * intent but assigned no operation yet. The warning list names what a plan does
 * not do (verify a backup, pull images, replace the orchestrator) so the
 * console never implies those happened.
 */
export function toUpgradePlan(plan: OrchestratorUpgradePlan): UpgradePlan {
    const warnings: string[] = []
    if (plan.images.length === 0) {
        warnings.push(
            'The plan carries no image map. The orchestrator cannot verify image presence for this plan.'
        )
    }
    if (plan.currentVersion === null) {
        warnings.push('The orchestrator did not report the running version.')
    }
    warnings.push(
        'Planning does not verify a backup, pull images or replace the orchestrator. Apply only succeeds after those steps happen outside this console.'
    )

    return {
        planId: plan.planId,
        currentVersion: plan.currentVersion,
        targetVersion: plan.targetVersion,
        imageSource: plan.imageSource,
        images: plan.images,
        steps: upgradeSteps('planned'),
        warnings,
        generatedAt: new Date().toISOString(),
    }
}
