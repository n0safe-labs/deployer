import type {
    UpgradeChannel,
    UpgradeImage,
    UpgradePlan,
    UpgradePreflight,
    UpgradePreflightCheck,
    UpgradeRunRecord,
    UpgradeRunStatus,
    UpgradeStep,
    UpgradeStepState,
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
 * The two product channels, with the honest description of each.
 *
 * `canary` follows the release tooling's `next` channel. It is not a nightly
 * build: a nightly is an untested artifact and is never offered as an upgrade
 * path here.
 */
export const UPGRADE_CHANNELS: readonly {
    readonly channel: UpgradeChannel
    readonly label: string
    readonly description: string
}[] = [
    {
        channel: 'stable',
        label: 'Stable',
        description: 'The release channel for production upgrades.',
    },
    {
        channel: 'canary',
        label: 'Canary',
        description:
            'Follows the release tooling’s next channel. It is not a nightly build.',
    },
]

export function upgradeChannelLabel(channel: UpgradeChannel | null): string {
    return channel === null
        ? 'Channel not recorded'
        : (UPGRADE_CHANNELS.find((entry) => entry.channel === channel)?.label ??
              channel)
}

export function upgradeChannelDescription(channel: UpgradeChannel): string {
    return (
        UPGRADE_CHANNELS.find((entry) => entry.channel === channel)
            ?.description ?? ''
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

// ─── Deployed release ───────────────────────────────────────────────────────

/**
 * One service the coordinator reports as deployed. The BFF status read carries
 * these facts on top of the screen DTO; absent on an orchestrator that predates
 * the release journal, so the fields below stay optional here.
 */
export interface UpgradeDeployedService {
    name: string
    version: string
    image: string
}

/** One service in the coordinator's resolved upgrade plan. */
export interface UpgradePlanService {
    name: string
    currentVersion: string | null
    targetVersion: string
    image: string
    migration: string | null
}

export type UpgradeStatusRead = UpgradeStatus & {
    deployedReleaseVersion?: string | null
    deployedServices?: readonly UpgradeDeployedService[]
}

export type UpgradePlanRead = Omit<UpgradePlan, 'images'> & {
    images: readonly (UpgradeImage & { version?: string | null })[]
    services?: readonly UpgradePlanService[]
}

/**
 * The BFF status read, with the deployed-release facts it adds. Identity at
 * runtime: the fields ride on the response, not on the screen DTO.
 */
export function upgradeStatusRead(
    status: UpgradeStatus | null | undefined
): UpgradeStatusRead | null {
    return status ?? null
}

export interface ServiceUpgradeRow {
    name: string
    deployedVersion: string | null
    deployedImage: string | null
    targetVersion: string | null
    targetImage: string | null
    migration: string | null
}

/**
 * One row per service, joining what the orchestrator reports deployed with the
 * plan that names it.
 *
 * Plan order leads, then the services only the status reports, in status order:
 * a service the plan does not name is still deployed and stays visible. A
 * deployed version wins over the plan's `currentVersion`, which is the version
 * the coordinator recorded when the plan was made, not a fresh read. No row is
 * sorted or invented; a missing batch of services produces an empty list.
 */
export function serviceUpgradeRows(
    status: UpgradeStatusRead | null,
    plan: UpgradePlanRead | null
): ServiceUpgradeRow[] {
    const deployed = new Map(
        (status?.deployedServices ?? []).map((service) => [
            service.name,
            service,
        ])
    )
    const planned = new Map(
        (plan?.services ?? []).map((service) => [service.name, service])
    )
    const names = [
        ...(plan?.services ?? []).map((service) => service.name),
        ...(status?.deployedServices ?? [])
            .map((service) => service.name)
            .filter((name) => !planned.has(name)),
    ]

    return names.map((name) => {
        const deployedService = deployed.get(name)
        const plannedService = planned.get(name)
        return {
            name,
            deployedVersion:
                deployedService?.version ??
                plannedService?.currentVersion ??
                null,
            deployedImage: deployedService?.image ?? null,
            targetVersion: plannedService?.targetVersion ?? null,
            targetImage: plannedService?.image ?? null,
            migration: plannedService?.migration ?? null,
        }
    })
}

export type ReleaseStandingKind = 'unknown' | 'mixed' | 'partial' | 'at-target'

export interface ReleaseStanding {
    kind: ReleaseStandingKind
    tone: 'idle' | 'motion' | 'live'
    word: string
    detail: string
}

/**
 * What the deployed release and the per-service versions jointly say.
 *
 * A partial rollout is motion, never a fault: some services are behind the
 * target, which is work in progress rather than a failure. A recorded release
 * with no service report is idle/unknown — the console says what it does not
 * know instead of assuming every service was upgraded.
 */
export function releaseStanding(
    status: UpgradeStatusRead | null
): ReleaseStanding {
    if (status?.deployedReleaseVersion == null) {
        return {
            kind: 'unknown',
            tone: 'idle',
            word: 'No deployed release',
            detail:
                'The orchestrator recorded no deployed release, so the per-service versions are unknown.',
        }
    }

    const release = status.deployedReleaseVersion
    if ((status.deployedServices ?? []).length === 0) {
        return {
            kind: 'unknown',
            tone: 'idle',
            word: 'Release recorded, services unknown',
            detail: `The orchestrator records ${release} as the deployed release, but reported no per-service versions.`,
        }
    }

    const versions = (status.deployedServices ?? []).map(
        (service) => service.version
    )
    const distinct = [...new Set(versions)]
    if (distinct.length > 1) {
        return {
            kind: 'mixed',
            tone: 'motion',
            word: 'Mixed versions',
            detail: `The reported service versions differ: ${distinct.join(', ')}.`,
        }
    }

    if (status.targetVersion !== null && release !== status.targetVersion) {
        return {
            kind: 'partial',
            tone: 'motion',
            word: 'Behind target',
            detail: `The deployed release is ${release} and the target is ${status.targetVersion}. The console cannot assume every service is on the target.`,
        }
    }

    if (versions.some((version) => version !== release)) {
        return {
            kind: 'mixed',
            tone: 'motion',
            word: 'Mixed versions',
            detail: `Every reported service is on ${distinct.join(', ')}, but the recorded deployed release is ${release}.`,
        }
    }

    if (status.targetVersion === null) {
        return {
            kind: 'unknown',
            tone: 'idle',
            word: 'Deployed release recorded',
            detail: `The deployed release is ${release}, but no target version is reported, so currency cannot be judged.`,
        }
    }

    return {
        kind: 'at-target',
        tone: 'live',
        word: 'At target',
        detail: `Every reported service is on the target release ${status.targetVersion}.`,
    }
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

// ─── Preflight ──────────────────────────────────────────────────────────────

export interface PreflightCheckView {
    id: UpgradePreflightCheck['id']
    label: string
    detail: string
    fix: string | null
    tone: 'live' | 'fault' | 'idle'
    word: string
}

/**
 * One row per check, with the tone the panel draws. `unknown` is `idle`, never
 * green: the control plane did not verify it, and the screen says so.
 */
export function preflightChecksView(
    report: UpgradePreflight
): PreflightCheckView[] {
    return report.checks.map((check) => ({
        id: check.id,
        label: check.label,
        detail: check.detail,
        fix: check.fix,
        ...preflightOutcomeMark(check.outcome),
    }))
}

function preflightOutcomeMark(outcome: UpgradePreflightCheck['outcome']): {
    tone: PreflightCheckView['tone']
    word: string
} {
    switch (outcome) {
        case 'ok':
            return { tone: 'live', word: 'OK' }
        case 'failed':
            return { tone: 'fault', word: 'Failed' }
        case 'unknown':
            return { tone: 'idle', word: 'Unknown' }
    }
}

/** "2 ok, 1 unknown, 0 failed" — every check is counted, none is hidden. */
export function preflightSummary(report: UpgradePreflight): string {
    const count = (outcome: UpgradePreflightCheck['outcome']) =>
        report.checks.filter((check) => check.outcome === outcome).length
    return `${String(count('ok'))} ok, ${String(count('unknown'))} unknown, ${String(count('failed'))} failed`
}

/**
 * The readiness sentence. `ready` means no check failed; it does not mean every
 * check passed, so a ready-with-unknowns report reads differently from a fully
 * verified one.
 */
export function preflightReadyCopy(
    report: UpgradePreflight | null | undefined
): string {
    if (report === null || report === undefined) {
        return 'No preflight has been run.'
    }
    if (report.targetVersion === null) {
        return 'No target version is known, so this preflight cannot say the upgrade is ready.'
    }
    const failed = report.checks.filter(
        (check) => check.outcome === 'failed'
    ).length
    if (failed > 0) {
        return `Preflight failed: ${String(failed)} check(s) failed. Fix them before applying.`
    }
    if (!report.ready) {
        return 'Not verified: no preflight was recorded for this run.'
    }
    const unknown = report.checks.filter(
        (check) => check.outcome === 'unknown'
    ).length
    if (unknown > 0) {
        return `Ready with ${String(unknown)} unknown check(s): the control plane could not verify them, and the node verifies them during apply.`
    }
    return 'Ready: every preflight check passed.'
}

// ─── Run history ────────────────────────────────────────────────────────────

export function runChannelLabel(run: UpgradeRunRecord): string {
    return upgradeChannelLabel(run.channel)
}

/** A run observed through status, not planned here, has no channel or source. */
export function runOriginLabel(run: UpgradeRunRecord): string {
    return run.channel === null
        ? 'Observed outside the console'
        : 'Planned in the console'
}

export function runBackupLabel(run: UpgradeRunRecord): string {
    return run.backupId === null
        ? 'No verified backup recorded'
        : `Backup ${run.backupId}`
}

export function runAttemptsLabel(attempts: number): string {
    return attempts === 1 ? '1 attempt' : `${String(attempts)} attempts`
}

export function upgradeStepMark(state: UpgradeStepState): {
    tone: 'idle' | 'motion' | 'live' | 'fault'
    word: string
} {
    switch (state) {
        case 'done':
            return { tone: 'live', word: 'Done' }
        case 'active':
            return { tone: 'motion', word: 'In progress' }
        case 'failed':
            return { tone: 'fault', word: 'Failed' }
        case 'skipped':
            return { tone: 'idle', word: 'Skipped' }
        case 'unknown':
            return { tone: 'idle', word: 'Unknown' }
        case 'pending':
            return { tone: 'idle', word: 'Pending' }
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
    if (
        steps.some(
            (step) => step.state === 'unknown' || step.state === 'failed'
        )
    ) {
        return null
    }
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
export function planBody(channel: UpgradeChannel = 'stable'): {
    readonly confirm: true
    readonly channel: UpgradeChannel
} {
    return { confirm: true, channel }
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
    plan: UpgradePlanRead | null,
    status: UpgradeStatusRead | null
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
