import type {
    PlatformAlert,
    PlatformAlertCode,
    PlatformAlertSeverity,
    PlatformApiTokenCounts,
    PlatformBackupSummary,
    PlatformCertificateCounts,
    PlatformDeploymentCounts,
    PlatformFleetCounts,
    PlatformInventoryCounts,
    PlatformOperationalSummary,
    PlatformQueueCounts,
    PlatformSloObjective,
    PlatformSloState,
    PlatformSloSummary,
    PlatformSloWindow,
} from '@deployer/bff-contracts'
import { securityScanMetadataSchema } from '@deployer/contracts-entities'
import type {
    DeploymentStatus,
    SecurityScanMetadata,
} from '@deployer/contracts-entities'

/** One millisecond in a day; named so every window says what unit it is in. */
const DAY_MS = 24 * 60 * 60 * 1000

/**
 * Three consecutive failed releases is a failing service, not one bad build.
 * The threshold is exported so the console copy, the docs and the tests read
 * the same number.
 */
export const DEPLOYMENT_FAILURE_STREAK_THRESHOLD = 3

/**
 * Platform backups are manual. A week without a completed archive is late
 * enough to say so, while a daily install is not nagged for a missed day.
 */
export const BACKUP_OVERDUE_AFTER_MS = 7 * DAY_MS

/** Certificates within two weeks of expiry are an operational task. */
export const CERTIFICATE_EXPIRY_WINDOW_MS = 14 * DAY_MS

/** API keys within two weeks of expiry are an operational task. */
export const API_TOKEN_EXPIRY_WINDOW_MS = 14 * DAY_MS

/** How many recent releases the alert derivation considers. */
export const ALERT_DEPLOYMENT_WINDOW = 200

/** The severity every alert code has, so a zero series and a row agree. */
export const ALERT_SEVERITY: Readonly<
    Record<PlatformAlertCode, PlatformAlertSeverity>
> = {
    'node-down': 'blocking',
    'deployment-failure-streak': 'blocking',
    'backup-failed': 'blocking',
    'backup-overdue': 'action',
    'certificate-expiring': 'action',
    'certificate-expired': 'blocking',
    'api-token-expiring': 'action',
    'api-token-expired': 'blocking',
    'scanner-gate-blocked': 'action',
    'slo-budget-exhausted': 'blocking',
    'slo-burn-rate': 'action',
}

/** The alert codes in a stable exposition order. */
export const ALERT_CODES = Object.keys(
    ALERT_SEVERITY
) as readonly PlatformAlertCode[]

/** The roots whose absence means the alert list is incomplete, not clear. */
export const ALERT_SOURCES = [
    'deploymentAlerts',
    'engine',
    'backups',
    'certificates',
    'apiTokens',
    'slo',
] as const

// ─── Raw rows the repository and clients return ───────────────────────────

export type RawDeploymentCounts = {
    readonly byStatus: Readonly<Record<DeploymentStatus, number>>
    readonly total: number
}

export type RawRecentDeployment = {
    readonly id: string
    readonly serviceId: string
    readonly serviceName: string | null
    readonly status: DeploymentStatus
    readonly createdAt: string
    readonly metadata: Record<string, unknown> | null
}

export type RawQueueCounts = {
    readonly queued: number
    readonly claimed: number
    readonly running: number
    readonly dead: number
}

export type RawInventoryCounts = {
    readonly services: number
    readonly projects: number
    readonly groups: number
}

export type RawRegistryServer = {
    readonly nodeId: string
    readonly displayName: string | null
    readonly status: 'active' | 'suspect' | 'draining' | 'revoked'
}

export type RawEngineNode = {
    readonly nodeId: string
    readonly hostname: string
    readonly state: 'active' | 'down'
    readonly swarmRole: 'manager' | 'worker' | 'none'
}

export type RawBackup = {
    readonly id: string
    readonly createdAt: string
    readonly sizeBytes: number
    readonly status: 'creating' | 'completed' | 'failed'
    readonly error: string | null
    readonly lastDrill: {
        readonly status: 'passed' | 'failed'
        readonly finishedAt: string
        readonly message: string
    } | null
}

export type RawBackupDestination = {
    readonly configured: boolean
    readonly misconfigured: boolean
    readonly healthy: boolean | null
    readonly endpoint: string | null
    readonly bucket: string | null
    readonly prefix: string | null
    readonly reason: string | null
}

export type RawBackupList = {
    readonly backups: readonly RawBackup[]
    readonly destination: RawBackupDestination
}

export type RawCertificate = {
    readonly host: string
    readonly status: 'valid' | 'expiring' | 'expired' | 'missing'
    readonly notBefore: string | null
    readonly notAfter: string | null
    readonly lastCheckedAt: string
}

export type RawApiKey = {
    readonly name: string
    readonly start: string | null
    readonly role: string
    readonly expiresAt: string | Date | null
    readonly createdAt: string | Date
    readonly enabled: boolean
}

// ─── SLO raw rows ────────────────────────────────────────────────────────

/** One window's aggregate, exactly as SQL produced it. */
export type RawSloWindow = {
    readonly samples: number
    readonly good: number
    /** Good samples that also met the latency threshold; 0 for objectives without one. */
    readonly latencyGood: number
    /** p95 over the samples that carried a duration. */
    readonly p95Ms: number | null
}

export type RawSloWindows = {
    readonly oneHour: RawSloWindow
    readonly sixHours: RawSloWindow
    readonly day: RawSloWindow
    /** The budget window (thirty days). */
    readonly month: RawSloWindow
}

/** A service-level objective's evidence: probe counts and latency. */
export type RawServiceSlo = {
    readonly serviceId: string
    readonly projectId: string
    readonly serviceName: string
    readonly windows: RawSloWindows
}

/** A project-level objective's evidence: finished releases and their duration. */
export type RawProjectDeploymentSlo = {
    readonly projectId: string
    readonly projectName: string
    readonly windows: RawSloWindows
}

type AlertInputs = {
    readonly nowMs: number
    readonly engine: readonly RawEngineNode[] | null
    readonly deployments: readonly RawRecentDeployment[] | null
    readonly backups: PlatformBackupSummary | null
    readonly certificates: readonly RawCertificate[] | null
    readonly apiTokens: readonly RawApiKey[] | null
    /** Optional so a caller that predates SLOs contributes no SLO alerts, not a fabricated clear. */
    readonly slo?: PlatformSloSummary | null
}

// ─── Normalisation helpers ────────────────────────────────────────────────

function iso(value: string | Date): string {
    return new Date(value).toISOString()
}

function parsed(value: string | Date | null): number | null {
    if (value === null) return null
    const time = new Date(value).getTime()
    return Number.isFinite(time) ? time : null
}

function daysBetween(fromMs: number, toMs: number): number {
    return Math.max(0, Math.floor(Math.abs(toMs - fromMs) / DAY_MS))
}

function shortId(id: string): string {
    return id.slice(0, 8)
}

export function toQueueCounts(raw: RawQueueCounts): PlatformQueueCounts {
    return {
        ready: raw.queued,
        running: raw.claimed + raw.running,
        dead: raw.dead,
    }
}

export function toDeploymentCounts(
    raw: RawDeploymentCounts
): PlatformDeploymentCounts {
    return { total: raw.total, byStatus: raw.byStatus }
}

export function toInventoryCounts(
    raw: RawInventoryCounts
): PlatformInventoryCounts {
    return {
        services: raw.services,
        projects: raw.projects,
        groups: raw.groups,
    }
}

export function toFleetCounts(input: {
    readonly registry: readonly RawRegistryServer[] | null
    readonly engine: readonly RawEngineNode[] | null
}): PlatformFleetCounts {
    const registry =
        input.registry === null
            ? null
            : {
                  active: input.registry.filter(
                      (row) => row.status === 'active'
                  ).length,
                  suspect: input.registry.filter(
                      (row) => row.status === 'suspect'
                  ).length,
                  draining: input.registry.filter(
                      (row) => row.status === 'draining'
                  ).length,
                  revoked: input.registry.filter(
                      (row) => row.status === 'revoked'
                  ).length,
              }
    const engine =
        input.engine === null
            ? null
            : {
                  active: input.engine.filter((row) => row.state === 'active')
                      .length,
                  down: input.engine.filter((row) => row.state === 'down')
                      .length,
                  managers: input.engine.filter(
                      (row) => row.swarmRole === 'manager'
                  ).length,
                  workers: input.engine.filter(
                      (row) => row.swarmRole === 'worker'
                  ).length,
              }
    return { registry, engine }
}

function destinationLabel(destination: RawBackupDestination): string | null {
    if (destination.bucket === null || destination.bucket === '') return null
    const prefix =
        destination.prefix === null || destination.prefix === ''
            ? ''
            : `/${destination.prefix.replace(/^\/+|\/+$/gu, '')}`
    return `s3://${destination.bucket}${prefix}`
}

/**
 * The backup block, newest first by creation time.
 *
 * `latest` is the newest archive of ANY status so a failed attempt is visible;
 * `lastCompleted` is the newest successful one. A missing row stays `null`:
 * "never backed up" and "not checked" were already separated by the block
 * being absent.
 */
export function toBackupSummary(raw: RawBackupList): PlatformBackupSummary {
    const ordered = [...raw.backups].sort(
        (left, right) =>
            Date.parse(right.createdAt) - Date.parse(left.createdAt)
    )
    const latest = ordered[0] ?? null
    const lastCompleted =
        ordered.find((backup) => backup.status === 'completed') ?? null
    const drills = ordered
        .flatMap((backup) =>
            backup.lastDrill === null ? [] : [backup.lastDrill]
        )
        .sort(
            (left, right) =>
                Date.parse(right.finishedAt) - Date.parse(left.finishedAt)
        )
    const drill = drills[0] ?? null
    return {
        destination: {
            configured: raw.destination.configured,
            misconfigured: raw.destination.misconfigured,
            healthy: raw.destination.healthy,
            label: destinationLabel(raw.destination),
            reason: raw.destination.reason,
        },
        latest:
            latest === null
                ? null
                : {
                      id: latest.id,
                      createdAt: iso(latest.createdAt),
                      status: latest.status,
                      sizeBytes: latest.sizeBytes,
                      error: latest.error,
                  },
        lastCompleted:
            lastCompleted === null
                ? null
                : {
                      id: lastCompleted.id,
                      createdAt: iso(lastCompleted.createdAt),
                      status: lastCompleted.status,
                      sizeBytes: lastCompleted.sizeBytes,
                      error: lastCompleted.error,
                  },
        lastDrill:
            drill === null
                ? null
                : {
                      status: drill.status,
                      finishedAt: iso(drill.finishedAt),
                      message: drill.message,
                  },
    }
}

function expiryOf(certificate: RawCertificate): number | null {
    return parsed(certificate.notAfter)
}

export function toCertificateCounts(
    certificates: readonly RawCertificate[],
    nowMs: number = Date.now()
): PlatformCertificateCounts {
    const counts = {
        total: certificates.length,
        valid: 0,
        expiring: 0,
        expired: 0,
        missing: 0,
        expiringSoon: 0,
    }
    for (const certificate of certificates) {
        counts[certificate.status] += 1
        // A missing certificate has no live notAfter to judge; counting a stale
        // value as "expiring soon" would turn a failed handshake into a guess.
        if (certificate.status === 'missing') continue
        const notAfter = expiryOf(certificate)
        if (notAfter === null) continue
        const remaining = notAfter - nowMs
        if (remaining >= 0 && remaining <= CERTIFICATE_EXPIRY_WINDOW_MS) {
            counts.expiringSoon += 1
        }
    }
    return counts
}

function keyExpiry(key: RawApiKey): number | null {
    return parsed(key.expiresAt)
}

export function toApiTokenCounts(
    keys: readonly RawApiKey[],
    nowMs: number = Date.now()
): PlatformApiTokenCounts {
    const counts = {
        scope: 'caller' as const,
        total: keys.length,
        expiringSoon: 0,
        expired: 0,
    }
    for (const key of keys) {
        if (!key.enabled) continue
        const expiresAt = keyExpiry(key)
        if (expiresAt === null) continue
        const remaining = expiresAt - nowMs
        if (remaining < 0) counts.expired += 1
        else if (remaining <= API_TOKEN_EXPIRY_WINDOW_MS)
            counts.expiringSoon += 1
    }
    return counts
}

/** The scanner verdict on a deployment, or null when the metadata has none. */
export function scannerBlockOf(
    metadata: Record<string, unknown> | null
): SecurityScanMetadata | 'blocked-unreadable' | null {
    const raw = metadata?.securityScan
    if (typeof raw !== 'object' || raw === null) return null
    const parsed = securityScanMetadataSchema.safeParse(raw)
    if (parsed.success) {
        return parsed.data.status === 'blocked' ? parsed.data : null
    }
    return Reflect.get(raw, 'status') === 'blocked'
        ? 'blocked-unreadable'
        : null
}

function formatScanCounts(metadata: SecurityScanMetadata): string {
    const counts = Object.entries(metadata.counts).filter(
        ([, value]) => value > 0
    )
    if (counts.length === 0) return 'no findings were recorded'
    return counts
        .map(([severity, value]) => `${severity} ${String(value)}`)
        .join(', ')
}

// ─── SLOs, error budgets and burn rates ──────────────────────────────────

/** Every objective is measured over a thirty-day budget window. */
export const SLO_WINDOW_SECONDS = 30 * 24 * 60 * 60
export const SLO_ONE_HOUR_SECONDS = 60 * 60
export const SLO_SIX_HOURS_SECONDS = 6 * 60 * 60
export const SLO_ONE_DAY_SECONDS = 24 * 60 * 60

/** A percentage over fewer samples than this is noise; the state stays unknown. */
export const SLO_MIN_SAMPLES = 10

export const SLO_SERVICE_AVAILABILITY_TARGET = 0.999
export const SLO_SERVICE_LATENCY_TARGET = 0.95
export const SLO_SERVICE_LATENCY_THRESHOLD_MS = 1_000
export const SLO_DEPLOYMENT_SUCCESS_TARGET = 0.95
export const SLO_DEPLOYMENT_LATENCY_TARGET = 0.9
export const SLO_DEPLOYMENT_P95_THRESHOLD_MS = 15 * 60 * 1_000

/**
 * The multi-window burn thresholds, from the SRE workbook shape: a fast burn
 * that would spend the budget in two days pages now, a slow burn that would
 * spend it in a month is an action item.
 */
export const SLO_CRITICAL_BURN_ONE_HOUR = 14.4
export const SLO_CRITICAL_BURN_SIX_HOURS = 6
export const SLO_AT_RISK_BURN_ONE_HOUR = 6
export const SLO_AT_RISK_BURN_SIX_HOURS = 2
export const SLO_AT_RISK_BURN_DAY = 1

/** The list the console can draw without a paginated query. */
export const SLO_MAX_OBJECTIVES = 250

const round3 = (value: number): number => Math.round(value * 1000) / 1000

/** Bad ratio ÷ allowed bad ratio. Null with no samples, never a healthy zero. */
export function sloBurnRate(
    window: { readonly samples: number; readonly good: number },
    target: number
): number | null {
    if (window.samples <= 0) return null
    const badRatio = 1 - window.good / window.samples
    const allowedBadRatio = 1 - target
    if (allowedBadRatio <= 0) return badRatio === 0 ? 0 : null
    return round3(Math.max(0, badRatio / allowedBadRatio))
}

export function sloGoodRatio(window: {
    readonly samples: number
    readonly good: number
}): number | null {
    return window.samples <= 0
        ? null
        : Math.min(1, Math.max(0, window.good / window.samples))
}

/**
 * The error budget inside one window.
 *
 * `allowed` is fractional on purpose: 0.1% of 500 samples is half a sample, and
 * rounding it up to one would claim a budget the objective never granted.
 * `remainingRatio` is the screen's number and is clamped to [0, 1].
 */
export function sloErrorBudget(
    window: { readonly samples: number; readonly good: number },
    target: number
): PlatformSloObjective['errorBudget'] {
    const allowed = window.samples * (1 - target)
    const consumed = Math.max(0, window.samples - window.good)
    const remaining = Math.max(0, allowed - consumed)
    const remainingRatio =
        allowed <= 0
            ? consumed === 0
                ? 1
                : 0
            : Math.min(1, Math.max(0, remaining / allowed))
    return {
        allowed: round3(allowed),
        consumed,
        remaining: round3(remaining),
        remainingRatio: round3(remainingRatio),
        exhausted: allowed <= 0 ? consumed > 0 : consumed >= allowed,
    }
}

/** One raw window as the contract's window shape. */
export function toPlatformSloWindow(
    raw: RawSloWindow,
    target: number,
    seconds: number
): PlatformSloWindow {
    return {
        seconds,
        samples: raw.samples,
        good: raw.good,
        p95Ms: raw.p95Ms,
        burnRate: sloBurnRate(raw, target),
    }
}

/**
 * The state of one objective.
 *
 * The budget window decides exhaustion; the fast windows decide whether the
 * budget will be gone long before the window closes. A short window with too few
 * samples is `unknown`, even when its ratio looks perfect.
 */
export function platformSloState(input: {
    readonly samples: number
    readonly budgetExhausted: boolean
    readonly burn: {
        readonly oneHour: number | null
        readonly sixHours: number | null
        readonly day: number | null
    }
}): PlatformSloState {
    if (input.samples < SLO_MIN_SAMPLES) return 'unknown'
    const critical =
        input.budgetExhausted ||
        (input.burn.oneHour !== null &&
            input.burn.oneHour >= SLO_CRITICAL_BURN_ONE_HOUR) ||
        (input.burn.sixHours !== null &&
            input.burn.sixHours >= SLO_CRITICAL_BURN_SIX_HOURS)
    if (critical) return 'exhausted'
    const atRisk =
        (input.burn.oneHour !== null &&
            input.burn.oneHour >= SLO_AT_RISK_BURN_ONE_HOUR) ||
        (input.burn.sixHours !== null &&
            input.burn.sixHours >= SLO_AT_RISK_BURN_SIX_HOURS) ||
        (input.burn.day !== null && input.burn.day >= SLO_AT_RISK_BURN_DAY)
    return atRisk ? 'at-risk' : 'meeting'
}

function objectiveOf(input: {
    readonly key: string
    readonly kind: PlatformSloObjective['kind']
    readonly scope: PlatformSloObjective['scope']
    readonly serviceId: string | null
    readonly projectId: string
    readonly subject: string
    readonly target: number
    readonly thresholdMs: number | null
    readonly windows: RawSloWindows
    /** Which window field carries the good count for this objective. */
    readonly goodOf: (window: RawSloWindow) => number
}): PlatformSloObjective {
    const month = input.windows.month
    const good = input.goodOf(month)
    const burn = {
        oneHour: sloBurnRate(
            {
                samples: input.windows.oneHour.samples,
                good: input.goodOf(input.windows.oneHour),
            },
            input.target
        ),
        sixHours: sloBurnRate(
            {
                samples: input.windows.sixHours.samples,
                good: input.goodOf(input.windows.sixHours),
            },
            input.target
        ),
        day: sloBurnRate(
            {
                samples: input.windows.day.samples,
                good: input.goodOf(input.windows.day),
            },
            input.target
        ),
    }
    const budget = sloErrorBudget(
        { samples: month.samples, good },
        input.target
    )
    return {
        key: input.key,
        kind: input.kind,
        scope: input.scope,
        serviceId: input.serviceId,
        projectId: input.projectId,
        subject: input.subject,
        target: input.target,
        windowSeconds: SLO_WINDOW_SECONDS,
        thresholdMs: input.thresholdMs,
        samples: month.samples,
        good,
        observedRatio: sloGoodRatio({ samples: month.samples, good }),
        observedP95Ms: month.p95Ms,
        errorBudget: budget,
        burnRate: burn,
        state: platformSloState({
            samples: month.samples,
            budgetExhausted: budget.exhausted,
            burn,
        }),
    }
}

function stateRank(state: PlatformSloState): number {
    switch (state) {
        case 'exhausted':
            return 0
        case 'at-risk':
            return 1
        case 'unknown':
            return 2
        case 'meeting':
            return 3
    }
}

/** The stable reading order inside one subject, independent of alphabetical luck. */
function kindRank(kind: PlatformSloObjective['kind']): number {
    switch (kind) {
        case 'availability':
            return 0
        case 'latency':
            return 1
        case 'deployment-success':
            return 2
        case 'deployment-latency':
            return 3
    }
}

/**
 * The objectives a platform can state from stored evidence.
 *
 * Services get availability (the share of healthy probes) and latency (the share
 * of probes inside one second). Projects get deployment success (successful over
 * finished releases) and deployment duration (successful releases whose rollout
 * finished inside fifteen minutes). The subject is the service/project name, so
 * an alert can be acted on without another read.
 */
export function toPlatformSloSummary(input: {
    readonly services: readonly RawServiceSlo[]
    readonly projects: readonly RawProjectDeploymentSlo[]
    readonly now: Date
}): PlatformSloSummary {
    const objectives: PlatformSloObjective[] = []
    for (const service of input.services) {
        objectives.push(
            objectiveOf({
                key: `service:${service.serviceId}:availability`,
                kind: 'availability',
                scope: 'service',
                serviceId: service.serviceId,
                projectId: service.projectId,
                subject: service.serviceName,
                target: SLO_SERVICE_AVAILABILITY_TARGET,
                thresholdMs: null,
                windows: service.windows,
                goodOf: (window) => window.good,
            }),
            objectiveOf({
                key: `service:${service.serviceId}:latency`,
                kind: 'latency',
                scope: 'service',
                serviceId: service.serviceId,
                projectId: service.projectId,
                subject: service.serviceName,
                target: SLO_SERVICE_LATENCY_TARGET,
                thresholdMs: SLO_SERVICE_LATENCY_THRESHOLD_MS,
                windows: service.windows,
                goodOf: (window) => window.latencyGood,
            })
        )
    }
    for (const project of input.projects) {
        objectives.push(
            objectiveOf({
                key: `project:${project.projectId}:deployment-success`,
                kind: 'deployment-success',
                scope: 'project',
                serviceId: null,
                projectId: project.projectId,
                subject: project.projectName,
                target: SLO_DEPLOYMENT_SUCCESS_TARGET,
                thresholdMs: null,
                windows: project.windows,
                goodOf: (window) => window.good,
            }),
            objectiveOf({
                key: `project:${project.projectId}:deployment-latency`,
                kind: 'deployment-latency',
                scope: 'project',
                serviceId: null,
                projectId: project.projectId,
                subject: project.projectName,
                target: SLO_DEPLOYMENT_LATENCY_TARGET,
                thresholdMs: SLO_DEPLOYMENT_P95_THRESHOLD_MS,
                windows: project.windows,
                goodOf: (window) => window.latencyGood,
            })
        )
    }
    objectives.sort(
        (left, right) =>
            stateRank(left.state) - stateRank(right.state) ||
            left.subject.localeCompare(right.subject) ||
            kindRank(left.kind) - kindRank(right.kind)
    )
    const bounded = objectives.slice(0, SLO_MAX_OBJECTIVES)
    return {
        objectives: bounded,
        exhausted: bounded.filter(
            (objective) => objective.state === 'exhausted'
        ).length,
        atRisk: bounded.filter((objective) => objective.state === 'at-risk')
            .length,
        generatedAt: input.now.toISOString(),
    }
}

function sloAlerts(summary: PlatformSloSummary | null): PlatformAlert[] {
    if (summary === null) return []
    const alerts: PlatformAlert[] = []
    for (const objective of summary.objectives) {
        if (objective.state === 'exhausted') {
            alerts.push({
                code: 'slo-budget-exhausted',
                severity: ALERT_SEVERITY['slo-budget-exhausted'],
                subject: `${objective.subject} · ${objective.kind}`,
                message: `The ${objective.kind} objective is exhausted: ${String(objective.good)} of ${String(objective.samples)} samples were good against a ${String(round3(objective.target * 100))}% target.`,
                // The budget is a derived statement about a window; the store does not record a crossing time.
                since: null,
            })
        } else if (objective.state === 'at-risk') {
            const fastest =
                objective.burnRate.oneHour ??
                objective.burnRate.sixHours ??
                objective.burnRate.day
            alerts.push({
                code: 'slo-burn-rate',
                severity: ALERT_SEVERITY['slo-burn-rate'],
                subject: `${objective.subject} · ${objective.kind}`,
                message: `The ${objective.kind} objective is burning at ${String(round3(fastest ?? 0))}× the budget rate; ${String(round3(objective.errorBudget.remainingRatio * 100))}% of the thirty-day budget remains.`,
                since: null,
            })
        }
    }
    return alerts
}

// ─── Alert derivation ────────────────────────────────────────────────────

function nodeAlerts(engine: readonly RawEngineNode[] | null): PlatformAlert[] {
    if (engine === null) return []
    return engine
        .filter((node) => node.state === 'down')
        .map((node) => ({
            code: 'node-down' as const,
            severity: ALERT_SEVERITY['node-down'],
            subject:
                node.hostname === '' ? shortId(node.nodeId) : node.hostname,
            message: `The Docker engine reports node ${node.nodeId} down.`,
            // The engine reports the current state, not when the transition happened.
            since: null,
        }))
}

function deploymentAlerts(
    deployments: readonly RawRecentDeployment[] | null
): PlatformAlert[] {
    if (deployments === null) return []
    const ordered = [...deployments].sort(
        (left, right) =>
            Date.parse(right.createdAt) - Date.parse(left.createdAt)
    )
    const grouped = new Map<string, RawRecentDeployment[]>()
    for (const deployment of ordered) {
        const rows = grouped.get(deployment.serviceId)
        if (rows === undefined) grouped.set(deployment.serviceId, [deployment])
        else rows.push(deployment)
    }

    const alerts: PlatformAlert[] = []
    for (const [serviceId, rows] of grouped) {
        const latest = rows[0]
        if (latest === undefined) continue
        const name = latest.serviceName ?? shortId(serviceId)

        // A streak is the run of failures at the head of the window. A success
        // (or any other terminal state) ends it, so a repaired service stops
        // producing the row without a write.
        let streak = 0
        let oldestFailed: RawRecentDeployment | null = null
        for (const row of rows) {
            if (row.status !== 'failed') break
            streak += 1
            oldestFailed = row
        }
        if (streak >= DEPLOYMENT_FAILURE_STREAK_THRESHOLD) {
            alerts.push({
                code: 'deployment-failure-streak',
                severity: ALERT_SEVERITY['deployment-failure-streak'],
                subject: name,
                message: `${String(streak)} consecutive failed releases (threshold ${String(DEPLOYMENT_FAILURE_STREAK_THRESHOLD)}).`,
                since:
                    oldestFailed === null ? null : iso(oldestFailed.createdAt),
            })
        }

        // Only the newest release per service can still be blocked; an older
        // blocked release followed by a successful one is history, not an alert.
        const scan = scannerBlockOf(latest.metadata)
        if (scan !== null) {
            alerts.push({
                code: 'scanner-gate-blocked',
                severity: ALERT_SEVERITY['scanner-gate-blocked'],
                subject: name,
                message:
                    scan === 'blocked-unreadable'
                        ? 'The newest release was blocked by the image security scan.'
                        : `The newest release was blocked by the image security scan: ${String(scan.totalFindings)} finding${scan.totalFindings === 1 ? '' : 's'} at or above '${scan.threshold}' (${formatScanCounts(scan)}).`,
                since: iso(latest.createdAt),
            })
        }
    }
    return alerts
}

function backupAlerts(
    backups: PlatformBackupSummary | null,
    nowMs: number
): PlatformAlert[] {
    if (backups === null) return []
    const alerts: PlatformAlert[] = []
    if (backups.latest?.status === 'failed') {
        alerts.push({
            code: 'backup-failed',
            severity: ALERT_SEVERITY['backup-failed'],
            subject: 'platform-database',
            message: `The newest platform database backup failed${backups.latest.error === null ? '.' : `: ${backups.latest.error}`}`,
            since: backups.latest.createdAt,
        })
    }

    if (backups.lastCompleted === null) {
        alerts.push({
            code: 'backup-overdue',
            severity: ALERT_SEVERITY['backup-overdue'],
            subject: 'platform-database',
            message:
                'No completed platform database backup is recorded; the threshold is 7 days.',
            since: null,
        })
        return alerts
    }

    const completedAt = Date.parse(backups.lastCompleted.createdAt)
    const overdueAt = completedAt + BACKUP_OVERDUE_AFTER_MS
    if (nowMs > overdueAt) {
        alerts.push({
            code: 'backup-overdue',
            severity: ALERT_SEVERITY['backup-overdue'],
            subject: 'platform-database',
            message: `The newest completed platform database backup is ${String(daysBetween(completedAt, nowMs))} days old; the threshold is 7 days.`,
            // The condition began seven days after the last completed archive.
            since: new Date(overdueAt).toISOString(),
        })
    }
    return alerts
}

function certificateAlerts(
    certificates: readonly RawCertificate[] | null,
    nowMs: number
): PlatformAlert[] {
    if (certificates === null) return []
    const alerts: PlatformAlert[] = []
    for (const certificate of certificates) {
        // The handshake produced no certificate; there is no expiry to trust.
        if (certificate.status === 'missing') continue
        const notAfter = expiryOf(certificate)
        if (notAfter === null) {
            if (certificate.status === 'expired') {
                alerts.push({
                    code: 'certificate-expired',
                    severity: ALERT_SEVERITY['certificate-expired'],
                    subject: certificate.host,
                    message:
                        'The certificate is reported expired; its expiry time is not recorded.',
                    since: null,
                })
            }
            continue
        }
        const remaining = notAfter - nowMs
        if (remaining < 0) {
            alerts.push({
                code: 'certificate-expired',
                severity: ALERT_SEVERITY['certificate-expired'],
                subject: certificate.host,
                message: `The certificate expired ${String(daysBetween(notAfter, nowMs))} day${daysBetween(notAfter, nowMs) === 1 ? '' : 's'} ago (${certificate.notAfter ?? 'expiry not recorded'}).`,
                since: certificate.notAfter,
            })
            continue
        }
        if (remaining <= CERTIFICATE_EXPIRY_WINDOW_MS) {
            const windowStart = notAfter - CERTIFICATE_EXPIRY_WINDOW_MS
            const issued = parsed(certificate.notBefore)
            alerts.push({
                code: 'certificate-expiring',
                severity: ALERT_SEVERITY['certificate-expiring'],
                subject: certificate.host,
                message: `The certificate expires in ${String(daysBetween(nowMs, notAfter))} day${daysBetween(nowMs, notAfter) === 1 ? '' : 's'} (${certificate.notAfter ?? 'expiry not recorded'}).`,
                // A certificate issued inside the window was already inside it
                // at issuance, so the condition never began before `notBefore`.
                since: new Date(
                    issued === null
                        ? windowStart
                        : Math.max(issued, windowStart)
                ).toISOString(),
            })
        }
    }
    return alerts
}

function tokenAlerts(
    keys: readonly RawApiKey[] | null,
    nowMs: number
): PlatformAlert[] {
    if (keys === null) return []
    const alerts: PlatformAlert[] = []
    for (const key of keys) {
        if (!key.enabled) continue
        const expiresAt = keyExpiry(key)
        if (expiresAt === null) continue
        const label =
            key.start === null || key.start === ''
                ? key.name
                : `${key.name} (${key.start}…)`
        const remaining = expiresAt - nowMs
        if (remaining < 0) {
            alerts.push({
                code: 'api-token-expired',
                severity: ALERT_SEVERITY['api-token-expired'],
                subject: key.name,
                message: `API key ${label} expired ${String(daysBetween(expiresAt, nowMs))} day${daysBetween(expiresAt, nowMs) === 1 ? '' : 's'} ago; its role ceiling was ${key.role}.`,
                since: new Date(expiresAt).toISOString(),
            })
            continue
        }
        if (remaining <= API_TOKEN_EXPIRY_WINDOW_MS) {
            const windowStart = expiresAt - API_TOKEN_EXPIRY_WINDOW_MS
            const createdAt = parsed(key.createdAt)
            alerts.push({
                code: 'api-token-expiring',
                severity: ALERT_SEVERITY['api-token-expiring'],
                subject: key.name,
                message: `API key ${label} expires in ${String(daysBetween(nowMs, expiresAt))} day${daysBetween(nowMs, expiresAt) === 1 ? '' : 's'} (${new Date(expiresAt).toISOString()}); its role ceiling is ${key.role}.`,
                // A key minted inside the window was already inside it at mint.
                since: new Date(
                    createdAt === null
                        ? windowStart
                        : Math.max(createdAt, windowStart)
                ).toISOString(),
            })
        }
    }
    return alerts
}

/**
 * Fold the sources that were actually read into one alert list.
 *
 * A source that is `null` contributes nothing. That is deliberate: the payload
 * names it in `notChecked`, and the Prometheus body says whether the list is
 * complete, so "no alerts" is never printed over an unread source.
 */
export function derivePlatformAlerts(input: AlertInputs): PlatformAlert[] {
    return [
        ...nodeAlerts(input.engine),
        ...deploymentAlerts(input.deployments),
        ...backupAlerts(input.backups, input.nowMs),
        ...certificateAlerts(input.certificates, input.nowMs),
        ...tokenAlerts(input.apiTokens, input.nowMs),
        ...sloAlerts(input.slo ?? null),
    ].sort(
        (left, right) =>
            severityRank(left.severity) - severityRank(right.severity) ||
            left.code.localeCompare(right.code) ||
            left.subject.localeCompare(right.subject)
    )
}

function severityRank(severity: PlatformAlertSeverity): number {
    return severity === 'blocking' ? 0 : 1
}

// ─── Prometheus text exposition ───────────────────────────────────────────

/** Escape one label value exactly as the text exposition format requires. */
export function escapePrometheusLabel(value: string): string {
    return value
        .replaceAll('\\', '\\\\')
        .replaceAll('\n', '\\n')
        .replaceAll('"', '\\"')
}

function label(name: string, value: string): string {
    return `${name}="${escapePrometheusLabel(value)}"`
}

function line(name: string, labels: readonly string[], value: number): string {
    const suffix = labels.length === 0 ? '' : `{${labels.join(',')}}`
    return `${name}${suffix} ${String(value)}`
}

function seconds(value: string): number {
    const parsedTime = Date.parse(value)
    return Number.isFinite(parsedTime) ? Math.floor(parsedTime / 1000) : 0
}

function isChecked(
    summary: PlatformOperationalSummary,
    source: (typeof summary.notChecked)[number]
): boolean {
    return (
        !summary.notChecked.includes(source) && !summary.denied.includes(source)
    )
}

/**
 * The `/metrics` body.
 *
 * ── BOUNDED CARDINALITY ─────────────────────────────────────────────────────
 * No label is a node, service, host or token name. A subject belongs in the
 * JSON summary (where the console can link to it), never in a Prometheus
 * series: a fleet of changing names would fill the scrape with dead series.
 *
 * ── NO FALSE ZERO ──────────────────────────────────────────────────────────
 * A family is emitted only when its source was checked. `source_checked`
 * states that per source, and `alerts_complete` says whether the zero-count
 * alert series is meaningful. A missing family is "not checked", not healthy.
 */
export function renderPlatformPrometheus(
    summary: PlatformOperationalSummary
): string {
    const lines: string[] = [
        '# HELP deployer_platform_summary_generated_timestamp_seconds When this snapshot was composed.',
        '# TYPE deployer_platform_summary_generated_timestamp_seconds gauge',
        line(
            'deployer_platform_summary_generated_timestamp_seconds',
            [],
            seconds(summary.generatedAt)
        ),
    ]

    const sources = [
        'deployments',
        'deploymentAlerts',
        'queue',
        'inventory',
        'nodes',
        'engine',
        'backups',
        'certificates',
        'apiTokens',
        'slo',
    ] as const
    lines.push(
        '# HELP deployer_platform_source_checked 1 when the source was read, 0 when it was not checked or denied.',
        '# TYPE deployer_platform_source_checked gauge',
        ...sources.map((source) =>
            line(
                'deployer_platform_source_checked',
                [label('source', source)],
                isChecked(summary, source) ? 1 : 0
            )
        )
    )

    if (summary.deployments !== null) {
        lines.push(
            '# HELP deployer_platform_deployments Release attempts by status.',
            '# TYPE deployer_platform_deployments gauge',
            ...Object.entries(summary.deployments.byStatus).map(
                ([status, value]) =>
                    line(
                        'deployer_platform_deployments',
                        [label('status', status)],
                        value
                    )
            ),
            '# HELP deployer_platform_deployments_total Every release attempt.',
            '# TYPE deployer_platform_deployments_total gauge',
            line(
                'deployer_platform_deployments_total',
                [],
                summary.deployments.total
            )
        )
    }

    if (summary.queue !== null) {
        lines.push(
            '# HELP deployer_platform_queue_jobs Durable deployment jobs by state.',
            '# TYPE deployer_platform_queue_jobs gauge',
            line(
                'deployer_platform_queue_jobs',
                [label('state', 'ready')],
                summary.queue.ready
            ),
            line(
                'deployer_platform_queue_jobs',
                [label('state', 'running')],
                summary.queue.running
            ),
            line(
                'deployer_platform_queue_jobs',
                [label('state', 'dead')],
                summary.queue.dead
            )
        )
    }

    if (summary.inventory !== null) {
        lines.push(
            '# HELP deployer_platform_inventory Stored platform entities by kind.',
            '# TYPE deployer_platform_inventory gauge',
            line(
                'deployer_platform_inventory',
                [label('kind', 'services')],
                summary.inventory.services
            ),
            line(
                'deployer_platform_inventory',
                [label('kind', 'projects')],
                summary.inventory.projects
            ),
            line(
                'deployer_platform_inventory',
                [label('kind', 'groups')],
                summary.inventory.groups
            )
        )
    }

    if (summary.fleet.registry !== null) {
        const registry = summary.fleet.registry
        lines.push(
            '# HELP deployer_platform_fleet_registry_nodes Node registry rows by lifecycle status.',
            '# TYPE deployer_platform_fleet_registry_nodes gauge',
            ...(['active', 'suspect', 'draining', 'revoked'] as const).map(
                (state) =>
                    line(
                        'deployer_platform_fleet_registry_nodes',
                        [label('state', state)],
                        registry[state]
                    )
            )
        )
    }

    if (summary.fleet.engine !== null) {
        const engine = summary.fleet.engine
        lines.push(
            '# HELP deployer_platform_fleet_engine_nodes Docker engine nodes by state.',
            '# TYPE deployer_platform_fleet_engine_nodes gauge',
            line(
                'deployer_platform_fleet_engine_nodes',
                [label('state', 'active')],
                engine.active
            ),
            line(
                'deployer_platform_fleet_engine_nodes',
                [label('state', 'down')],
                engine.down
            ),
            '# HELP deployer_platform_fleet_engine_roles Docker engine nodes by swarm role.',
            '# TYPE deployer_platform_fleet_engine_roles gauge',
            line(
                'deployer_platform_fleet_engine_roles',
                [label('role', 'manager')],
                engine.managers
            ),
            line(
                'deployer_platform_fleet_engine_roles',
                [label('role', 'worker')],
                engine.workers
            )
        )
    }

    if (summary.backups !== null) {
        const backups = summary.backups
        lines.push(
            '# HELP deployer_platform_backup_destination_configured 1 when an off-host backup destination is configured.',
            '# TYPE deployer_platform_backup_destination_configured gauge',
            line(
                'deployer_platform_backup_destination_configured',
                [],
                backups.destination.configured ? 1 : 0
            )
        )
        if (backups.destination.healthy !== null) {
            lines.push(
                '# HELP deployer_platform_backup_destination_healthy 1 when the destination health probe passed.',
                '# TYPE deployer_platform_backup_destination_healthy gauge',
                line(
                    'deployer_platform_backup_destination_healthy',
                    [],
                    backups.destination.healthy ? 1 : 0
                )
            )
        }
        if (backups.lastCompleted !== null) {
            lines.push(
                '# HELP deployer_platform_backup_last_success_timestamp_seconds When the newest completed backup was created.',
                '# TYPE deployer_platform_backup_last_success_timestamp_seconds gauge',
                line(
                    'deployer_platform_backup_last_success_timestamp_seconds',
                    [],
                    seconds(backups.lastCompleted.createdAt)
                )
            )
        }
        if (backups.lastDrill !== null) {
            lines.push(
                '# HELP deployer_platform_backup_last_drill_timestamp_seconds When the most recent restore drill finished.',
                '# TYPE deployer_platform_backup_last_drill_timestamp_seconds gauge',
                line(
                    'deployer_platform_backup_last_drill_timestamp_seconds',
                    [],
                    seconds(backups.lastDrill.finishedAt)
                )
            )
        }
    }

    if (summary.certificates !== null) {
        const certificates = summary.certificates
        lines.push(
            '# HELP deployer_platform_certificates Probed domain certificates by state.',
            '# TYPE deployer_platform_certificates gauge',
            ...(['valid', 'expiring', 'expired', 'missing'] as const).map(
                (state) =>
                    line(
                        'deployer_platform_certificates',
                        [label('status', state)],
                        certificates[state]
                    )
            ),
            '# HELP deployer_platform_certificates_expiring_soon Certificates whose recorded expiry is within 14 days.',
            '# TYPE deployer_platform_certificates_expiring_soon gauge',
            line(
                'deployer_platform_certificates_expiring_soon',
                [],
                certificates.expiringSoon
            )
        )
    }

    if (summary.apiTokens !== null) {
        lines.push(
            "# HELP deployer_platform_api_tokens The caller's own API keys, by state.",
            '# TYPE deployer_platform_api_tokens gauge',
            line(
                'deployer_platform_api_tokens',
                [label('scope', 'caller'), label('state', 'total')],
                summary.apiTokens.total
            ),
            line(
                'deployer_platform_api_tokens',
                [label('scope', 'caller'), label('state', 'expiring')],
                summary.apiTokens.expiringSoon
            ),
            line(
                'deployer_platform_api_tokens',
                [label('scope', 'caller'), label('state', 'expired')],
                summary.apiTokens.expired
            )
        )
    }

    if (summary.slo !== null) {
        const byState = new Map<string, number>()
        for (const objective of summary.slo.objectives) {
            byState.set(
                objective.state,
                (byState.get(objective.state) ?? 0) + 1
            )
        }
        const worstBurn = summary.slo.objectives.reduce(
            (worst, objective) =>
                Math.max(
                    worst,
                    objective.burnRate.oneHour ?? 0,
                    objective.burnRate.sixHours ?? 0,
                    objective.burnRate.day ?? 0
                ),
            0
        )
        lines.push(
            '# HELP deployer_platform_slo_objectives Objectives by state.',
            '# TYPE deployer_platform_slo_objectives gauge',
            ...(['meeting', 'at-risk', 'exhausted', 'unknown'] as const).map(
                (state) =>
                    line(
                        'deployer_platform_slo_objectives',
                        [label('state', state)],
                        byState.get(state) ?? 0
                    )
            ),
            '# HELP deployer_platform_slo_worst_burn_rate The highest burn rate across every objective and window.',
            '# TYPE deployer_platform_slo_worst_burn_rate gauge',
            line('deployer_platform_slo_worst_burn_rate', [], worstBurn)
        )
    }

    const complete = ALERT_SOURCES.every((source) => isChecked(summary, source))
    lines.push(
        '# HELP deployer_platform_alerts_complete 1 when every alert source was checked, so a zero count is meaningful.',
        '# TYPE deployer_platform_alerts_complete gauge',
        line('deployer_platform_alerts_complete', [], complete ? 1 : 0)
    )

    const counts = new Map<string, number>()
    for (const alert of summary.alerts) {
        const key = `${alert.code}\u0000${alert.severity}`
        counts.set(key, (counts.get(key) ?? 0) + 1)
    }
    lines.push(
        '# HELP deployer_platform_active_alerts Active alert signals by code and severity.',
        '# TYPE deployer_platform_active_alerts gauge'
    )
    if (complete) {
        for (const code of ALERT_CODES) {
            const severity = ALERT_SEVERITY[code]
            lines.push(
                line(
                    'deployer_platform_active_alerts',
                    [label('code', code), label('severity', severity)],
                    counts.get(`${code}\u0000${severity}`) ?? 0
                )
            )
        }
    } else {
        for (const [key, value] of counts) {
            const [code = '', severity = 'action'] = key.split('\u0000')
            lines.push(
                line(
                    'deployer_platform_active_alerts',
                    [label('code', code), label('severity', severity)],
                    value
                )
            )
        }
    }

    // A trailing newline is part of the format; an exporter rejects a body without it.
    return `${lines.join('\n')}\n`
}
