import type {
    UpgradePlan,
    UpgradeRunStatus,
    UpgradeStep,
    UpgradeStatus,
    UpgradeUpdateSource,
} from '@deployer/bff-contracts'

/** The platform roles the BFF accepts for the upgrade surface. */
export const UPGRADE_OPERATOR_ROLES = [
    'superAdmin',
    'admin',
    'operator',
] as const

export function isUpgradeOperator(role: string | null | undefined): boolean {
    return (
        role !== null &&
        role !== undefined &&
        (UPGRADE_OPERATOR_ROLES as readonly string[]).includes(role)
    )
}

/**
 * A refusal, not a transient read failure.
 *
 * oRPC carries the HTTP status either at the top level or under `data`; the
 * screen must not draw a retry for a decision the server already made.
 */
export function isUpgradeForbidden(error: unknown): boolean {
    if (typeof error !== 'object' || error === null) return false
    const candidate = error as {
        status?: unknown
        data?: { status?: unknown }
        code?: unknown
    }
    return (
        candidate.status === 403 ||
        candidate.data?.status === 403 ||
        candidate.code === 'FORBIDDEN'
    )
}

/** A planned run with no operation or plan id cannot be begun from this console. */
export function plannedRunHasNoPlan(status: UpgradeStatus | null): boolean {
    return (
        status !== null &&
        status.status === 'planned' &&
        status.operationId === null
    )
}

export interface UpgradeStatusMark {
    tone: 'idle' | 'motion' | 'live' | 'fault'
    word: string
}

/** One vocabulary for the status enum, used by the badge and the tests. */
export function upgradeStatusMark(status: UpgradeRunStatus): UpgradeStatusMark {
    switch (status) {
        case 'idle':
            return { tone: 'idle', word: 'No run' }
        case 'planned':
            return { tone: 'motion', word: 'Planned' }
        case 'backup_verified':
            return { tone: 'motion', word: 'Backup verified' }
        case 'orchestrator_replaced':
            return { tone: 'motion', word: 'Orchestrator replaced' }
        case 'tier_rolling':
            return { tone: 'motion', word: 'Tier rolling' }
        case 'agent_rolling':
            return { tone: 'motion', word: 'Agent rolling' }
        case 'succeeded':
            return { tone: 'live', word: 'Succeeded' }
        case 'rolled_back':
            return { tone: 'idle', word: 'Rolled back' }
        case 'failed':
            return { tone: 'fault', word: 'Failed' }
    }
}

export function isTerminalStatus(status: UpgradeRunStatus): boolean {
    return (
        status === 'succeeded' ||
        status === 'rolled_back' ||
        status === 'failed'
    )
}

/**
 * The coordinator's `currentVersion` is the version recorded when the plan was
 * made. For an idle node that is the running version; for a run it is the
 * version the run started from, which is what a rollback would restore.
 */
export function statusVersionLabel(status: UpgradeStatus): string {
    return status.status === 'idle'
        ? 'Current version'
        : 'Version before this run'
}

/** How the update check's source reads on the screen. */
export function updateSourceLabel(source: UpgradeUpdateSource): string {
    switch (source) {
        case 'channel-index':
            return 'Channel index'
        case 'manifest':
            return 'Release manifest'
        case 'unconfigured':
            return 'Not configured'
        case 'unreachable':
            return 'Unreachable'
        case 'invalid':
            return 'Unreadable'
    }
}

/** How many canonical steps are done, for the one determinate bar this screen shows. */
export function completedSteps(steps: readonly UpgradeStep[]): number {
    return steps.filter((step) => step.state === 'done').length
}

/**
 * A run that failed or was rolled back has no stage history (the coordinator
 * overwrites it), so the console refuses to draw a percentage for it.
 */
export function stepProgress(steps: readonly UpgradeStep[]): number | null {
    if (steps.length === 0) return null
    if (steps.some((step) => step.state === 'unknown')) return null
    return Math.round((completedSteps(steps) / steps.length) * 100)
}

export type UpgradeIntent =
    | { readonly kind: 'plan' }
    | { readonly kind: 'begin'; readonly planId: string }
    | {
          readonly kind: 'apply'
          readonly operationId: string
          readonly retry: boolean
      }
    | { readonly kind: 'rollback'; readonly operationId: string }

/**
 * The exact bodies the BFF accepts. Kept in one place so a button, a dialog and
 * a test cannot disagree about `confirm` or about what apply names.
 */
export function planBody(): { readonly confirm: true } {
    return { confirm: true }
}

export function beginBody(planId: string): {
    readonly planId: string
    readonly confirm: true
} {
    return { planId, confirm: true }
}

export function applyBody(operationId: string): {
    readonly operationId: string
    readonly confirm: true
} {
    return { operationId, confirm: true }
}

export function rollbackBody(operationId: string): {
    readonly operationId: string
    readonly confirm: true
} {
    return { operationId, confirm: true }
}

export function mutationBody(intent: UpgradeIntent) {
    switch (intent.kind) {
        case 'plan':
            return planBody()
        case 'begin':
            return beginBody(intent.planId)
        case 'apply':
            return applyBody(intent.operationId)
        case 'rollback':
            return rollbackBody(intent.operationId)
    }
}

/**
 * What the operator may do next.
 *
 * Begin is offered for a plan this session holds while no operation is active,
 * and again after a rollback: the coordinator starts a new operation for a
 * rolled-back plan, so "begin again" is the real retry path. Apply and rollback
 * always name the id the coordinator issued. A new plan is offered only when no
 * run is in flight, or after a terminal run.
 *
 * Rollback is offered for a failed run (the recovery path) and for a succeeded
 * run (undo an upgrade you no longer want). It is not offered while a roll is
 * in flight: the coordinator's rollback is a journal transition, not a way to
 * cancel work that is still running.
 */
export function upgradeActions(
    plan: UpgradePlan | null,
    status: UpgradeStatus | null
): UpgradeIntent[] {
    if (status === null) return []

    const actions: UpgradeIntent[] = []
    const active =
        status.operationId !== null &&
        !isTerminalStatus(status.status) &&
        status.status !== 'idle'
    const canBeginAgain =
        status.status === 'rolled_back' && status.operationId !== null

    if (
        plan !== null &&
        (status.operationId === null || canBeginAgain) &&
        status.status !== 'failed' &&
        status.status !== 'succeeded'
    ) {
        actions.push({ kind: 'begin', planId: plan.planId })
    }

    if (
        status.operationId !== null &&
        status.status !== 'succeeded' &&
        status.status !== 'rolled_back'
    ) {
        actions.push({
            kind: 'apply',
            operationId: status.operationId,
            retry: status.status === 'failed',
        })
    }

    if (
        status.operationId !== null &&
        (status.status === 'failed' || status.status === 'succeeded')
    ) {
        actions.push({
            kind: 'rollback',
            operationId: status.operationId,
        })
    }

    if (
        !active &&
        status.operationId === null &&
        plan === null &&
        status.status !== 'failed'
    ) {
        actions.push({ kind: 'plan' })
    }

    if (
        (status.status === 'succeeded' || status.status === 'rolled_back') &&
        !actions.some((action) => action.kind === 'plan')
    ) {
        actions.push({ kind: 'plan' })
    }

    return actions
}

export function actionLabel(intent: UpgradeIntent): string {
    switch (intent.kind) {
        case 'plan':
            return 'Plan upgrade'
        case 'begin':
            return 'Begin'
        case 'apply':
            return intent.retry ? 'Retry apply' : 'Apply'
        case 'rollback':
            return 'Roll back'
    }
}

export interface UpgradeConfirmation {
    title: string
    consequence: string
    confirmLabel: string
    destructive: boolean
}

/** The dialog copy is part of the safety rule, so it lives with the payloads. */
export function confirmationFor(intent: UpgradeIntent): UpgradeConfirmation {
    switch (intent.kind) {
        case 'plan':
            return {
                title: 'Plan the upgrade to the orchestrator’s target?',
                consequence:
                    'This records a plan row in the orchestrator journal using the target release and image map the orchestrator itself resolves. It does not verify a backup, pull images or change a container.',
                confirmLabel: 'Plan upgrade',
                destructive: false,
            }
        case 'begin':
            return {
                title: `Begin upgrade plan ${intent.planId}?`,
                consequence:
                    'The orchestrator assigns an operation id to this plan and records the node as upgrading. This console cannot prove a backup was taken, so it does not claim one; no container changes yet.',
                confirmLabel: 'Begin upgrade',
                destructive: false,
            }
        case 'apply':
            return {
                title: intent.retry
                    ? `Retry operation ${intent.operationId}?`
                    : `Apply upgrade operation ${intent.operationId}?`,
                consequence:
                    'The orchestrator requires that it already runs the target release and that every planned image is present; it then converges and health-gates the tier. A version or image mismatch is refused, not worked around.',
                confirmLabel: intent.retry ? 'Retry apply' : 'Apply upgrade',
                destructive: true,
            }
        case 'rollback':
            return {
                title: `Roll back operation ${intent.operationId}?`,
                consequence:
                    'The orchestrator marks this operation rolled back and asks the release now running to reconverge. If the release/CLI path has already restored the previous orchestrator image, that restores the previous tier; if it has not, the run is recorded as rolled back and the current tier stays. The console cannot pull or restore an image itself.',
                confirmLabel: 'Roll back',
                destructive: true,
            }
    }
}
