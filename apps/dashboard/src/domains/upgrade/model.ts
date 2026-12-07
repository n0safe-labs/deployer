import type {
    UpgradePlan,
    UpgradeRunStatus,
    UpgradeStep,
    UpgradeStatus,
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
 * The status read has no stream. A run in flight is reread every five seconds;
 * every other state (including a failure) waits for the operator's Refresh.
 * Never a tight poll, and never polling in a background tab.
 */
export function upgradeRefreshInterval(
    status: UpgradeRunStatus | null | undefined
): number | false {
    if (status === null || status === undefined) return false
    if (isTerminalStatus(status) || status === 'idle') return false
    return 5_000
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
 * Begin is offered only for a plan this session holds and only while no
 * operation is active: the coordinator rejects an unknown plan, and a second
 * begin during a roll would overwrite the operation the screen is watching.
 * Apply and rollback always name the id the coordinator issued. A new plan is
 * offered only when no run is in flight.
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

    if (
        plan !== null &&
        status.operationId === null &&
        !isTerminalStatus(status.status)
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

    if (status.operationId !== null && status.status === 'failed') {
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
                    'This marks the run rolled back and asks the orchestrator’s current environment to reconverge. It does not restore the previous orchestrator or images by itself; restore those through the release/CLI path first.',
                confirmLabel: 'Roll back',
                destructive: true,
            }
    }
}
