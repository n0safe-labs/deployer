import type {
    FleetImageScanPolicy,
    FleetImageScanRollup,
} from '@deployer/bff-contracts'

/**
 * Pure image-scan fleet rollup. No database, no clock: `now` and the read rows are arguments.
 *
 * An image without a scan, a failed scan, or a scan where no vulnerability scanner completed is
 * never clean — it is `unscanned` or `unavailable`. Findings are counted only from images whose
 * current-generation scan is `scanned` or `stale`.
 */

export type ScanRollupLifecycleRow = {
    readonly imageIdentifierNormalized: string
    readonly currentGeneration: number
}

export type ScanRollupScanRow = {
    readonly imageIdentifierNormalized: string
    readonly imageGeneration: number
    readonly scanStatus: 'completed' | 'error'
    readonly vulnerabilities: readonly unknown[]
    readonly scanSummary: unknown
    readonly lastUpdated: Date
}

export type BuildFleetImageScanRollupInput = {
    readonly generatedAt: string
    readonly policy: FleetImageScanPolicy
    readonly lifecycle: readonly ScanRollupLifecycleRow[]
    readonly scans: readonly ScanRollupScanRow[]
    readonly now: number
}

const SEVERITIES = ['critical', 'high', 'medium', 'low'] as const
type FindingSeverity = (typeof SEVERITIES)[number] | 'unknown'

const HOUR_MS = 60 * 60 * 1000

function severityOf(value: unknown): FindingSeverity {
    if (typeof value !== 'string') return 'unknown'
    const normalized = value.trim().toLowerCase()
    return (SEVERITIES as readonly string[]).includes(normalized)
        ? (normalized as (typeof SEVERITIES)[number])
        : 'unknown'
}

function hasCompletedVulnerabilityScanner(scanSummary: unknown): boolean {
    if (typeof scanSummary !== 'object' || scanSummary === null) return false
    const scanners = (scanSummary as { readonly scanners?: unknown }).scanners
    if (!Array.isArray(scanners)) return false
    return scanners.some((entry) => {
        if (typeof entry !== 'object' || entry === null) return false
        const scanner = (entry as { readonly scanner?: unknown }).scanner
        const status = (entry as { readonly status?: unknown }).status
        return (
            (scanner === 'trivy' || scanner === 'grype') &&
            status === 'completed'
        )
    })
}

function dateMs(value: unknown): number | null {
    if (value instanceof Date) {
        const ms = value.getTime()
        return Number.isNaN(ms) ? null : ms
    }
    if (typeof value === 'string') {
        const ms = Date.parse(value)
        return Number.isNaN(ms) ? null : ms
    }
    return null
}

type LatestScan = ScanRollupScanRow

function latestScansByGeneration(
    scans: readonly ScanRollupScanRow[]
): ReadonlyMap<string, ReadonlyMap<number, LatestScan>> {
    const byIdentifier = new Map<string, Map<number, LatestScan>>()
    for (const scan of scans) {
        let byGeneration = byIdentifier.get(scan.imageIdentifierNormalized)
        if (byGeneration === undefined) {
            byGeneration = new Map()
            byIdentifier.set(scan.imageIdentifierNormalized, byGeneration)
        }
        const existing = byGeneration.get(scan.imageGeneration)
        if (existing === undefined) {
            byGeneration.set(scan.imageGeneration, scan)
            continue
        }
        const existingMs = dateMs(existing.lastUpdated) ?? -Infinity
        const candidateMs = dateMs(scan.lastUpdated) ?? -Infinity
        if (candidateMs > existingMs) {
            byGeneration.set(scan.imageGeneration, scan)
        }
    }
    return byIdentifier
}

export function buildFleetImageScanRollup(
    input: BuildFleetImageScanRollupInput
): FleetImageScanRollup {
    const scansByIdentifier = latestScansByGeneration(input.scans)
    const maxAgeMs = input.policy.rescanMaxAgeHours * HOUR_MS

    const findings = {
        critical: 0,
        high: 0,
        medium: 0,
        low: 0,
        unknown: 0,
        total: 0,
    }
    const affectedImages = {
        critical: 0,
        high: 0,
        medium: 0,
        low: 0,
        total: 0,
    }
    const totals = {
        images: input.lifecycle.length,
        scanned: 0,
        stale: 0,
        unscanned: 0,
        unavailable: 0,
    }
    let lastScanMs: number | null = null
    for (const scan of input.scans) {
        const ms = dateMs(scan.lastUpdated)
        if (ms !== null && (lastScanMs === null || ms > lastScanMs)) {
            lastScanMs = ms
        }
    }

    for (const lifecycle of input.lifecycle) {
        const scan = scansByIdentifier
            .get(lifecycle.imageIdentifierNormalized)
            ?.get(lifecycle.currentGeneration)
        if (scan === undefined) {
            totals.unscanned += 1
            continue
        }
        if (
            scan.scanStatus !== 'completed' ||
            !hasCompletedVulnerabilityScanner(scan.scanSummary)
        ) {
            totals.unavailable += 1
            continue
        }
        const updatedMs = dateMs(scan.lastUpdated)
        if (updatedMs === null) {
            totals.unavailable += 1
            continue
        }
        const stale = input.now - updatedMs > maxAgeMs
        if (stale) totals.stale += 1
        else totals.scanned += 1

        const seenSeverity = new Set<FindingSeverity>()
        for (const vulnerability of scan.vulnerabilities) {
            const severity =
                typeof vulnerability === 'object' && vulnerability !== null
                    ? severityOf(
                          (
                              vulnerability as {
                                  readonly severity?: unknown
                              }
                          ).severity
                      )
                    : 'unknown'
            findings[severity] += 1
            findings.total += 1
            seenSeverity.add(severity)
        }
        for (const severity of SEVERITIES) {
            if (seenSeverity.has(severity)) affectedImages[severity] += 1
        }
        if (seenSeverity.size > 0) affectedImages.total += 1
    }

    return {
        generatedAt: input.generatedAt,
        policy: input.policy,
        totals,
        findings,
        affectedImages,
        lastScanAt:
            lastScanMs === null ? null : new Date(lastScanMs).toISOString(),
    }
}
