import type {
    UpgradePlan,
    UpgradePreflight,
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
 * The evidence the BFF holds itself, as opposed to the coordinator's one
 * status field. The backup is the BFF's own: `begin` takes it before it calls
 * the coordinator, so it is real even while the coordinator still reports
 * `planned`.
 */
export type UpgradeStepEvidence = {
    readonly backupId?: string | null
    readonly backupVerifiedAt?: string | null
}

const BACKUP_STEP = 'backup_verified' as const

/**
 * The failure codes the coordinator writes into `detail` (`CODE: sentence`).
 * Each one names the stage that refused to advance; the mapping is the only
 * way the console can show a failed step instead of "unknown".
 */
const FAILURE_STEPS = [
    ['UPGRADE_ORCHESTRATOR_VERSION_MISMATCH', 'orchestrator_replaced'],
    ['UPGRADE_IMAGE_MISSING', 'orchestrator_replaced'],
    ['UPGRADE_TIER_', 'tier_rolling'],
    ['UPGRADE_AGENT_', 'agent_rolling'],
    ['UPGRADE_STAMP_', 'succeeded'],
] as const

type UpgradeStepId = (typeof STEPS)[number]['id']

function failingStepOf(detail: string | null): UpgradeStepId | null {
    if (detail === null) return null
    for (const [prefix, step] of FAILURE_STEPS) {
        if (detail.startsWith(prefix)) return step
    }
    return null
}

/**
 * Apply the BFF's own backup evidence to the derived steps.
 *
 * A step may only read `done` when the control plane recorded the backup that
 * step names. A run the BFF mirrored from the CLI has no such row, so its
 * backup step stays `unknown` even when the coordinator has moved past it: the
 * console must not claim a backup nobody here verified.
 */
function withBackupEvidence(
    steps: readonly UpgradeStep[],
    evidence: UpgradeStepEvidence
): UpgradeStep[] {
    const backupId = evidence.backupId ?? null
    return steps.map((step) => {
        if (step.id !== BACKUP_STEP) return step
        if (backupId === null) {
            if (step.state === 'pending') return step
            return {
                ...step,
                state: 'unknown' as const,
                detail: 'No verified pre-upgrade backup is recorded in the control plane for this run.',
            }
        }
        if (step.state === 'done') return step
        return {
            ...step,
            state: 'done' as const,
            detail:
                evidence.backupVerifiedAt === null ||
                evidence.backupVerifiedAt === undefined
                    ? `Platform backup ${backupId} is recorded for this run.`
                    : `Platform backup ${backupId} completed at ${evidence.backupVerifiedAt}.`,
        }
    })
}

/**
 * The ordered steps of a run.
 *
 * ── WHY THE FAILED STEP IS DERIVED FROM THE DETAIL PREFIX ──────────────────
 * The coordinator stores ONE status per run: `fail()` overwrites the stage it
 * reached. It exposes no event history, so the detail's typed prefix
 * (`UPGRADE_TIER_FAILED: …`) is the only stage evidence it kept. A recognised
 * prefix marks the prior steps done, that step `failed` and the rest pending.
 * An unrecognised failure stays `unknown` rather than guessing.
 *
 * ── WHY THE BACKUP STEP NEEDS THE BFF'S OWN EVIDENCE ───────────────────────
 * `begin` takes the platform backup before it calls the coordinator. That row
 * is the proof; a plan that says `planned` can still have a verified backup.
 * Conversely, a CLI-driven run has no BFF backup row, so its backup step is
 * `unknown` even if the coordinator moved on.
 */
export function upgradeSteps(
    status: UpgradeRunStatus,
    detail: string | null = null,
    evidence: UpgradeStepEvidence = {}
): UpgradeStep[] {
    const plain = (next: readonly UpgradeStep[]): UpgradeStep[] =>
        withBackupEvidence(next, evidence)

    if (status === 'idle') {
        return plain(
            STEPS.map((step) => ({
                ...step,
                state: 'pending' as const,
                detail: null,
            }))
        )
    }

    if (status === 'succeeded') {
        return plain(
            STEPS.map((step) => ({
                ...step,
                state: 'done' as const,
                detail: null,
            }))
        )
    }

    if (status === 'failed') {
        const failing = failingStepOf(detail)
        if (failing === null) {
            return plain(
                STEPS.map((step, index) => ({
                    ...step,
                    state:
                        index === 0
                            ? ('done' as const)
                            : step.id === BACKUP_STEP && evidence.backupId
                              ? ('done' as const)
                              : ('unknown' as const),
                    detail: null,
                }))
            )
        }
        const failingIndex = STEPS.findIndex((step) => step.id === failing)
        return plain(
            STEPS.map((step, index) => ({
                ...step,
                state:
                    index < failingIndex
                        ? ('done' as const)
                        : index === failingIndex
                          ? ('failed' as const)
                          : ('pending' as const),
                detail: index === failingIndex ? detail : null,
            }))
        )
    }

    if (status === 'rolled_back') {
        return plain(
            STEPS.map((step, index) => ({
                ...step,
                state:
                    index === 0
                        ? ('done' as const)
                        : step.id === BACKUP_STEP && evidence.backupId
                          ? ('done' as const)
                          : ('unknown' as const),
                detail: null,
            }))
        )
    }

    if (status === 'planned') {
        return plain(
            STEPS.map((step, index) => ({
                ...step,
                state: index === 0 ? ('done' as const) : ('pending' as const),
                detail: null,
            }))
        )
    }

    const current = STEPS.findIndex((step) => step.id === status)
    // backup_verified and orchestrator_replaced are checkpoints too: their step
    // is done and the next one has not started. The rolling states are the ones
    // with an active step.
    const checkpoint =
        status === 'backup_verified' || status === 'orchestrator_replaced'
    return plain(
        STEPS.map((step, index) => ({
            ...step,
            state:
                index < current || (checkpoint && index === current)
                    ? ('done' as const)
                    : index === current
                      ? ('active' as const)
                      : ('pending' as const),
            detail: null,
        }))
    )
}

/** Facts the screen must state rather than smooth over. */
export function upgradeStatusWarnings(
    status: UpgradeRunStatus,
    currentVersion: string | null,
    targetVersion: string | null,
    detail: string | null = null,
    evidence: UpgradeStepEvidence = {}
): string[] {
    const warnings: string[] = []
    const failingStep = failingStepOf(detail)
    const backupId = evidence.backupId ?? null

    if (status === 'idle') {
        warnings.push('No upgrade run is recorded on this node.')
    }
    if (status === 'failed') {
        warnings.push(
            failingStep === null
                ? 'The run failed. The coordinator keeps only the terminal status, so the console cannot name the exact step that failed; the detail and the orchestrator logs are the evidence. Retry apply reuses this operation id, so it retries the same plan rather than creating a new one.'
                : `The run failed at the '${failingStep}' stage; the detail names the failure code. Prior steps are inferred from that code, and every later step was not reached. Retry apply reuses this operation id, so it retries the same plan rather than creating a new one.`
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
    if (status !== 'idle' && backupId === null) {
        warnings.push(
            'No verified pre-upgrade backup is recorded in the control plane for this run. The console cannot claim the run is backup-protected.'
        )
    }

    return warnings
}

export type UpgradeStatusContext = {
    readonly preflight?: UpgradePreflight | null
    readonly backupId?: string | null
    readonly backupVerifiedAt?: string | null
}

/**
 * What the deployed-release read cannot say. A recorded release with no
 * per-service list means the coordinator rolled one release but never persisted
 * which service version came from it; saying nothing would let the console
 * imply the per-service versions are known. A null release is the pre-first-
 * upgrade state, not a warning.
 */
export function deployedReleaseWarnings(
    deployedReleaseVersion: string | null,
    deployedServices: readonly { readonly name: string }[]
): string[] {
    if (deployedReleaseVersion === null) return []
    if (deployedServices.length > 0) return []
    return [
        `The coordinator reports release ${deployedReleaseVersion} deployed but no per-service deployed versions. The per-service deployed versions are unknown here; only the release version is recorded.`,
    ]
}

export function toUpgradeStatus(
    status: OrchestratorUpgradeStatus,
    context: UpgradeStatusContext = {}
): UpgradeStatus {
    const detail = status.detail ?? null
    const evidence = {
        backupId: context.backupId ?? null,
        backupVerifiedAt: context.backupVerifiedAt ?? null,
    }
    const deployedReleaseVersion = status.deployedReleaseVersion ?? null
    const deployedServices = status.deployedServices ?? []
    return {
        status: status.status,
        currentVersion: status.currentVersion,
        targetVersion: status.targetVersion,
        deployedReleaseVersion,
        deployedServices,
        operationId: status.operationId,
        detail,
        steps: upgradeSteps(status.status, detail, evidence),
        preflight: context.preflight ?? null,
        backupId: evidence.backupId,
        backupVerifiedAt: evidence.backupVerifiedAt,
        warnings: [
            ...upgradeStatusWarnings(
                status.status,
                status.currentVersion,
                status.targetVersion,
                detail,
                evidence
            ),
            ...deployedReleaseWarnings(
                deployedReleaseVersion,
                deployedServices
            ),
        ],
        generatedAt: new Date().toISOString(),
    }
}

/**
 * A plan is rendered with the preflight the BFF persisted beside it. The
 * warning list names what a plan does not do (pull images, replace the
 * orchestrator, verify node health) so the console never implies those
 * happened.
 */
export function toUpgradePlan(
    plan: OrchestratorUpgradePlan,
    preflight: UpgradePreflight | null = null
): UpgradePlan {
    const warnings: string[] = []
    const services = plan.services
    if (plan.images.length === 0) {
        warnings.push(
            'The plan carries no image map. The orchestrator cannot verify image presence for this plan.'
        )
    }
    if (services.length === 0) {
        warnings.push(
            'The plan carries no per-service targets. Per-service target versions and migrations are unknown for this plan.'
        )
    }
    if (plan.currentVersion === null) {
        warnings.push('The orchestrator did not report the running version.')
    }
    if (preflight !== null && !preflight.ready) {
        warnings.push(
            'The preflight reports a failed check. Review it before beginning; apply still verifies the node itself.'
        )
    }
    warnings.push(
        'Planning does not pull images or replace the orchestrator. Apply only succeeds after those steps happen outside this console.'
    )

    return {
        planId: plan.planId,
        currentVersion: plan.currentVersion,
        targetVersion: plan.targetVersion,
        imageSource: plan.imageSource,
        images: plan.images.map((image) => ({
            key: image.key,
            ref: image.ref,
            version: image.version ?? null,
        })),
        services,
        steps: upgradeSteps('planned'),
        preflight,
        warnings,
        generatedAt: new Date().toISOString(),
    }
}
