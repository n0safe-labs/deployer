import type {
    PlatformAlertCode,
    PlatformMetricSource,
} from '@deployer/bff-contracts'

/** How an alert code reads on the page and where a person goes to act on it. */
const ALERTS: Readonly<
    Record<PlatformAlertCode, { label: string; href: string }>
> = {
    'node-down': { label: 'Node down', href: '/fleet/nodes' },
    'deployment-failure-streak': {
        label: 'Deployment failure streak',
        href: '/releases',
    },
    'backup-failed': { label: 'Backup failed', href: '/backups' },
    'backup-overdue': { label: 'Backup overdue', href: '/backups' },
    'certificate-expiring': {
        label: 'Certificate expiring',
        href: '/network/certificates',
    },
    'certificate-expired': {
        label: 'Certificate expired',
        href: '/network/certificates',
    },
    'api-token-expiring': {
        label: 'API key expiring',
        href: '/access/keys',
    },
    'api-token-expired': { label: 'API key expired', href: '/access/keys' },
    'scanner-gate-blocked': {
        label: 'Scanner gate blocked',
        href: '/releases',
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
