import { imageRegistryHost, normalizeRegistryHost } from '@deployer/docker'

import type {
    ProjectRegistryGcResult,
    ProjectVulnerabilitySummary,
} from '@deployer/runtime-contracts'

/**
 * C05 / FEAT-041 — the pure rules behind the project registry surface.
 *
 * Everything here is a value in / value out: repository identity, the retention
 * plan and the scan summary. The OCI client, the ledger join and the database
 * stay in the services, so the decisions are tested without a registry.
 */

export type ProjectRepositoryIdentity = {
    /** Canonical host (`docker.io`, `ghcr.io`, `127.0.0.1:5000`). */
    readonly host: string
    /** Repository path without the host (`library/nginx`, `team/app`). */
    readonly path: string
}

const SCHEME = /^https?:\/\//i

/**
 * Split a repository/image name into its registry host and path.
 *
 * `imageRegistryHost` is the deploy path's own rule, so the repository the panel
 * shows resolves to the same credential an image pull would use. `docker.io` is
 * implicit when the first segment is not a host.
 */
export function parseRepositoryIdentity(
    value: string
): ProjectRepositoryIdentity {
    const trimmed = value
        .trim()
        .replace(SCHEME, '')
        .replace(/\/+$/, '')
        .toLowerCase()
    const host = normalizeRegistryHost(imageRegistryHost(trimmed))
    const first = trimmed.split('/')[0] ?? ''
    const explicitHost =
        trimmed.includes('/') &&
        (first.includes('.') || first.includes(':') || first === 'localhost')
    if (!explicitHost) {
        return { host, path: trimmed }
    }
    if (first === 'docker.io') {
        return { host, path: trimmed.slice(first.length + 1) }
    }
    return { host, path: trimmed.slice(first.length + 1) }
}

/** The canonical `host/path` form the API reports and the credential lookup uses. */
export function canonicalRepository(value: string): string {
    const withoutDigest = value.trim().split('@')[0] ?? ''
    const lastSlash = withoutDigest.lastIndexOf('/')
    const lastColon = withoutDigest.lastIndexOf(':')
    const name =
        lastColon > lastSlash
            ? withoutDigest.slice(0, lastColon)
            : withoutDigest
    const identity = parseRepositoryIdentity(name)
    return `${identity.host}/${identity.path}`
}

/** The repository part of an image reference, without tag or digest. */
export function repositoryOfImage(image: string): string | null {
    const withoutDigest = image.trim().split('@')[0] ?? ''
    if (withoutDigest.length === 0) return null
    const lastSlash = withoutDigest.lastIndexOf('/')
    const lastColon = withoutDigest.lastIndexOf(':')
    const name =
        lastColon > lastSlash
            ? withoutDigest.slice(0, lastColon)
            : withoutDigest
    if (name.trim().length === 0) return null
    return canonicalRepository(name)
}

/** The tag an image reference names, or null for a digest reference. */
export function tagOfImage(image: string): string | null {
    const value = image.trim()
    if (value.includes('@')) return null
    const lastSlash = value.lastIndexOf('/')
    const lastColon = value.lastIndexOf(':')
    return lastColon > lastSlash ? value.slice(lastColon + 1) : null
}

/** `sha256:…` → `…`; Docker Hub's scan identity stores the bare hash. */
export function digestHash(digest: string): string {
    return digest
        .trim()
        .toLowerCase()
        .replace(/^sha256:/, '')
}

/**
 * The identifiers the EXISTING scanner may have stored for this digest.
 *
 * `buildCanonicalImageIdentifier` (docker.repository) writes
 * `registry/repository@hash`; older rows can carry the bare id. Querying the
 * canonical spelling first and the others as fallbacks never fabricates a match:
 * the scan store returns a row only when one exists.
 */
export function scanIdentifiersForDigest(
    repository: string,
    digest: string
): string[] {
    const identity = parseRepositoryIdentity(repository)
    const hash = digestHash(digest)
    return [
        `${identity.host}/${identity.path}@${hash}`,
        `${identity.path}@${hash}`,
        hash,
    ]
}

/** The exact command the runtime's Trivy scanner runs, for an unscanned image. */
export function manualTrivyCommand(reference: string): string {
    return `trivy image --quiet --format json --severity CRITICAL,HIGH,MEDIUM,LOW --timeout 10m ${reference}`
}

export function unavailableVulnerabilities(
    reason: string,
    reference: string
): ProjectVulnerabilitySummary {
    return {
        status: 'unavailable',
        scanner: null,
        scannedAt: null,
        counts: {
            critical: 0,
            high: 0,
            medium: 0,
            low: 0,
            unknown: 0,
        },
        findings: [],
        reason,
        manualCommand: manualTrivyCommand(reference),
    }
}

export type StoredScanRow = {
    readonly vulnerabilities: unknown
    readonly scanSummary: Record<string, unknown>
    readonly scanStatus: 'completed' | 'error'
    readonly lastUpdated: Date
}

const SEVERITIES = ['critical', 'high', 'medium', 'low'] as const

type Severity = (typeof SEVERITIES)[number]

const SEVERITY_RANK: Record<Severity, number> = {
    critical: 4,
    high: 3,
    medium: 2,
    low: 1,
}

function recordOf(value: unknown): Record<string, unknown> | null {
    return typeof value === 'object' && value !== null
        ? (value as Record<string, unknown>)
        : null
}

function textOf(value: unknown): string | null {
    return typeof value === 'string' && value.trim().length > 0
        ? value.trim()
        : null
}

function severityOf(value: unknown): Severity | 'unknown' {
    const normalized =
        typeof value === 'string' ? value.trim().toLowerCase() : ''
    return (SEVERITIES as readonly string[]).includes(normalized)
        ? (normalized as Severity)
        : 'unknown'
}

function scannersOf(summary: Record<string, unknown>): string {
    const scanners = Array.isArray(summary.scanners) ? summary.scanners : []
    const completed = scanners
        .map((entry) => recordOf(entry))
        .filter((entry): entry is Record<string, unknown> => entry !== null)
        .filter(
            (entry) =>
                entry.status === 'completed' &&
                (entry.scanner === 'trivy' || entry.scanner === 'grype')
        )
        .map((entry) => textOf(entry.scanner))
        .filter((entry): entry is string => entry !== null)
    return [...new Set(completed)].join(', ')
}

/**
 * Map the scanner's stored verdict to the panel's summary.
 *
 * Counts come from the stored findings, never from a re-scan. A persisted
 * `error` row means no vulnerability scanner completed, which is NOT a clean
 * image: it is `unavailable` with that reason.
 */
export function summarizeStoredScan(
    row: StoredScanRow,
    limit: number,
    reference: string
): ProjectVulnerabilitySummary {
    if (row.scanStatus === 'error') {
        const scanners = Array.isArray(row.scanSummary.scanners)
            ? row.scanSummary.scanners
            : []
        const errors = scanners
            .map((entry) => recordOf(entry))
            .filter((entry): entry is Record<string, unknown> => entry !== null)
            .map((entry) => textOf(entry.error))
            .filter((entry): entry is string => entry !== null)
        return unavailableVulnerabilities(
            errors.length > 0
                ? `The scanner could not complete a vulnerability scan: ${errors.join('; ')}`
                : 'The scanner could not complete a vulnerability scan for this digest.',
            reference
        )
    }

    const entries = Array.isArray(row.vulnerabilities)
        ? row.vulnerabilities
        : []
    const counts = {
        critical: 0,
        high: 0,
        medium: 0,
        low: 0,
        unknown: 0,
    }
    const findings = entries
        .map((entry) => recordOf(entry))
        .filter((entry): entry is Record<string, unknown> => entry !== null)
        .map((entry) => {
            const severity = severityOf(entry.severity)
            counts[severity] += 1
            return {
                id: textOf(entry.id),
                package: textOf(entry.packageName),
                version: textOf(entry.currentVersion),
                severity,
                title: textOf(entry.description),
                fixedIn: textOf(entry.fixedVersion),
                rank: severity === 'unknown' ? 0 : SEVERITY_RANK[severity],
            }
        })
        .sort((left, right) => right.rank - left.rank)
        .slice(0, limit)
        .map((finding) => ({
            id: finding.id,
            package: finding.package,
            version: finding.version,
            severity: finding.severity,
            title: finding.title,
            fixedIn: finding.fixedIn,
        }))

    return {
        status: 'scanned',
        scanner: scannersOf(row.scanSummary) || null,
        scannedAt:
            textOf(row.scanSummary.scannedAt) ?? row.lastUpdated.toISOString(),
        counts,
        findings,
        reason: null,
        manualCommand: null,
    }
}

// ─── Retention ───────────────────────────────────────────────────────────────

export type ProjectRegistryTagDescriptor = {
    readonly tag: string
    readonly digest: string | null
    /** When the registry says the tag's manifest was created; null when unknown. */
    readonly createdAt: string | null
}

export type ProjectRegistryGcCandidate = {
    readonly repository: string
    readonly tag: string
    readonly digest: string | null
    readonly reason: string
}

export type ProjectRegistryGcRefusal = {
    readonly repository: string
    readonly tag: string
    readonly reason: string
}

export type ProjectRegistryGcPlan = {
    readonly candidates: ProjectRegistryGcCandidate[]
    readonly refused: ProjectRegistryGcRefusal[]
}

const DAY_MS = 24 * 60 * 60 * 1000

function createdEpoch(value: string | null): number | null {
    if (value === null) return null
    const parsed = Date.parse(value)
    return Number.isNaN(parsed) ? null : parsed
}

/**
 * The retention plan for one repository.
 *
 * `keepLast` protects the newest N tags by the registry's creation time. A tag
 * whose age the registry did not report is never deleted: an unknown age could
 * be tomorrow's rollback target, and the honest answer is a refusal the screen
 * shows. The age rule only ever narrows what `keepLast` leaves.
 */
export function planProjectRegistryGc(input: {
    readonly repository: string
    readonly tags: readonly ProjectRegistryTagDescriptor[]
    readonly keepLast: number
    readonly olderThanDays: number | null
    readonly now: number
}): ProjectRegistryGcPlan {
    const ranked = [...input.tags].sort((left, right) => {
        const leftTime = createdEpoch(left.createdAt)
        const rightTime = createdEpoch(right.createdAt)
        if (leftTime !== rightTime) {
            if (leftTime === null) return 1
            if (rightTime === null) return -1
            return rightTime - leftTime
        }
        return right.tag.localeCompare(left.tag)
    })

    const cutoff =
        input.olderThanDays === null
            ? null
            : input.now - input.olderThanDays * DAY_MS
    const candidates: ProjectRegistryGcCandidate[] = []
    const refused: ProjectRegistryGcRefusal[] = []

    ranked.forEach((entry, index) => {
        const insideKeep = index < input.keepLast
        if (insideKeep) return
        const created = createdEpoch(entry.createdAt)
        if (created === null) {
            refused.push({
                repository: input.repository,
                tag: entry.tag,
                reason: 'The registry did not report when this tag was pushed, so retention cannot judge it.',
            })
            return
        }
        const reasons: string[] = [
            `outside the newest ${String(input.keepLast)} tags`,
        ]
        if (cutoff !== null && created <= cutoff) {
            reasons.push(`older than ${String(input.olderThanDays)} day(s)`)
        }
        if (reasons.length === 0) return
        candidates.push({
            repository: input.repository,
            tag: entry.tag,
            digest: entry.digest,
            reason: reasons.join('; '),
        })
    })

    return { candidates, refused }
}

/** The empty GC answer a failed listing returns: nothing was deleted. */
export function failedProjectRegistryGc(
    registryError: string,
    now: string
): ProjectRegistryGcResult {
    return {
        dryRun: true,
        candidates: [],
        deleted: [],
        refused: [],
        reclaimedBytes: null,
        registryError,
        completedAt: now,
    }
}
