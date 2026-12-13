import type {
    PlatformAlertCode,
    PlatformMetricSource,
    PlatformSloKind,
    PlatformSloObjective,
    PlatformSloState,
} from '@deployer/bff-contracts'

import {
    AccessKeys,
    Backups,
    Metrics,
    NetworkCertificates,
    Releases,
} from '@/routes'

/** How an alert code reads on the page and where a person goes to act on it. */
const ALERTS: Readonly<
    Record<PlatformAlertCode, { label: string; href: string }>
> = {
    // No `/fleet/nodes` builder exists yet (only the per-node route), so this stays literal.
    'node-down': { label: 'Node down', href: '/fleet/nodes' },
    'deployment-failure-streak': {
        label: 'Deployment failure streak',
        href: Releases(),
    },
    'backup-failed': { label: 'Backup failed', href: Backups() },
    'backup-overdue': { label: 'Backup overdue', href: Backups() },
    'certificate-expiring': {
        label: 'Certificate expiring',
        href: NetworkCertificates(),
    },
    'certificate-expired': {
        label: 'Certificate expired',
        href: NetworkCertificates(),
    },
    'api-token-expiring': {
        label: 'API key expiring',
        href: AccessKeys(),
    },
    'api-token-expired': { label: 'API key expired', href: AccessKeys() },
    'scanner-gate-blocked': {
        label: 'Scanner gate blocked',
        href: Releases(),
    },
    'slo-budget-exhausted': {
        label: 'SLO budget exhausted',
        href: Metrics(),
    },
    'slo-burn-rate': {
        label: 'SLO burning too fast',
        href: Metrics(),
    },
}

export function alertLabel(code: PlatformAlertCode): string {
    return ALERTS[code].label
}

export function alertHref(code: PlatformAlertCode): string {
    return ALERTS[code].href
}

/** Human names for the sources a partial read names. */
const SOURCES: Readonly<Record<PlatformMetricSource, string>> = {
    deployments: 'release counts',
    deploymentAlerts: 'the recent releases used for alerts',
    queue: 'the deployment queue',
    inventory: 'groups, projects and services',
    nodes: 'the node registry',
    engine: 'the Docker engine',
    backups: 'platform backups',
    certificates: 'certificates',
    apiTokens: 'your API keys',
    slo: 'service and deployment SLOs',
}

export function sourceLabel(source: PlatformMetricSource): string {
    return SOURCES[source]
}

/** The sources an alert is derived from; the release COUNTS are not one. */
const ALERT_SOURCES: ReadonlySet<PlatformMetricSource> = new Set([
    'deploymentAlerts',
    'engine',
    'backups',
    'certificates',
    'apiTokens',
    'slo',
])

export function isAlertSource(source: PlatformMetricSource): boolean {
    return ALERT_SOURCES.has(source)
}

/** A count, or the truth: a missing read is not a zero. */
export function countLabel(
    value: number | null | undefined,
    checked: boolean
): string {
    if (!checked) return 'Not checked'
    return value === null || value === undefined ? 'Not checked' : String(value)
}

/** The machine-readable facts `ReadError` can show, when the failure carries them. */
export interface ReadErrorFacts {
    readonly status?: number
    readonly code?: string
}

/**
 * Pull the HTTP status and contract code out of an oRPC failure.
 *
 * A plain `Error` has neither, and a blank string is not a fact; the helper
 * returns only what is actually present so `ReadError` never prints "undefined".
 */
export function readErrorFacts(error: unknown): ReadErrorFacts {
    if (typeof error !== 'object' || error === null) return {}
    const candidate = error as {
        readonly status?: unknown
        readonly code?: unknown
        readonly data?: {
            readonly status?: unknown
            readonly code?: unknown
        } | null
    }
    const status =
        typeof candidate.status === 'number'
            ? candidate.status
            : typeof candidate.data?.status === 'number'
              ? candidate.data.status
              : undefined
    const rawCode = candidate.code ?? candidate.data?.code
    const code =
        typeof rawCode === 'string' && rawCode.trim() !== ''
            ? rawCode
            : undefined
    return {
        ...(status === undefined ? {} : { status }),
        ...(code === undefined ? {} : { code }),
    }
}

// ─── SLO presentation ────────────────────────────────────────────────────

export function sloKindLabel(kind: PlatformSloKind): string {
    switch (kind) {
        case 'availability':
            return 'Availability'
        case 'latency':
            return 'Probe latency'
        case 'deployment-success':
            return 'Deployment success'
        case 'deployment-latency':
            return 'Deployment duration'
    }
}

export function sloStateLabel(state: PlatformSloState): string {
    switch (state) {
        case 'meeting':
            return 'Meeting'
        case 'at-risk':
            return 'At risk'
        case 'exhausted':
            return 'Exhausted'
        case 'unknown':
            return 'Not enough samples'
    }
}

/** The one place an SLO state becomes a shape: live, motion, fault or idle only. */
export function sloStateTone(
    state: PlatformSloState
): 'live' | 'motion' | 'fault' | 'idle' {
    switch (state) {
        case 'meeting':
            return 'live'
        case 'at-risk':
            return 'motion'
        case 'exhausted':
            return 'fault'
        case 'unknown':
            return 'idle'
    }
}

/** `99.9%` for a ratio objective, `95% ≤ 900 ms` for a latency objective. */
export function sloObjectiveLabel(objective: PlatformSloObjective): string {
    if (objective.thresholdMs !== null) {
        return `${String(round1(objective.target * 100))}% ≤ ${String(objective.thresholdMs)} ms`
    }
    return `${String(round1(objective.target * 100))}%`
}

/** `99.95%` observed availability, or the p95 for a latency objective. */
export function sloObservedLabel(objective: PlatformSloObjective): string {
    const latency =
        objective.kind === 'latency' || objective.kind === 'deployment-latency'
    if (latency && objective.observedP95Ms !== null) {
        return `p95 ${String(Math.round(objective.observedP95Ms))} ms`
    }
    if (objective.observedRatio === null) return 'No samples'
    return `${String(round1(objective.observedRatio * 100))}%`
}

/** A burn rate, to one decimal; a missing window is "not checked", never 0. */
export function sloBurnLabel(value: number | null): string {
    return value === null ? '—' : `${String(round1(value))}×`
}

/** The percentage of the budget left, floored so 0 shows the exhaustion. */
export function sloBudgetLabel(objective: PlatformSloObjective): string {
    return `${String(round1(objective.errorBudget.remainingRatio * 100))}%`
}

function round1(value: number): number {
    return Math.round(value * 10) / 10
}
