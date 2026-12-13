import type {
    DockerImageInspectDetail,
    DockerImageLayerEfficiency,
    DockerImageScannerResult,
    DockerImageSecurityScanEvent,
    DockerVulnerabilityEntry,
} from '@deployer/contracts-entities'

/** Ten minutes: a first scan pulls the Trivy and Grype databases before it reports. */
export const VULNERABILITY_SCAN_TIMEOUT_MS = 600_000
export const VULNERABILITY_LOG_TAIL = 10_000
export const DEFAULT_IMAGE_SCAN_SCANNER_PARALLELISM = 3

export type ResolvedImageSecurityScan = {
    vulnerabilities: DockerImageInspectDetail['vulnerabilities']
    scanSummary: DockerImageInspectDetail['scanSummary']
}

export type DockerImageLifecycleRecord = {
    imageIdentifierNormalized: string
    currentGeneration: number
    lifecycleState: 'alive' | 'deleted'
}

export type DockerImageLifecycleUpsertResult = {
    imageIdentifierNormalized: string
    imageGeneration: number
    revived: boolean
}

export type RawImageSecurityScan = {
    vulnerabilities: DockerImageInspectDetail['vulnerabilities']
    scanSummary: Omit<
        NonNullable<DockerImageInspectDetail['scanSummary']>,
        'cached'
    >
}

/** The only two statuses the scan tables accept. */
export type PersistedScanStatus = 'completed' | 'error'

/**
 * The status a finished scan is persisted with, derived from its own scanner results.
 *
 * Trivy and Grype are the vulnerability scanners; Dive reports layer efficiency and never
 * decides the status. A scan where every vulnerability scanner failed (or could not run)
 * produced no findings because nothing looked — persisting `completed` would read as clean.
 *
 * - all vulnerability scanners failed/unavailable -> `error`
 * - at least one vulnerability scanner completed, or all were skipped -> `completed`
 * - no scanner results at all -> `error` (an empty summary is not evidence of a clean image)
 */
export function deriveScanStatus(
    scanners: readonly DockerImageScannerResult[]
): PersistedScanStatus {
    const vulnerabilityScanners = scanners.filter(
        (result) => result.scanner === 'trivy' || result.scanner === 'grype'
    )
    if (vulnerabilityScanners.length === 0) {
        return 'error'
    }
    return vulnerabilityScanners.every(
        (result) =>
            result.status === 'failed' || result.status === 'unavailable'
    )
        ? 'error'
        : 'completed'
}

export type ScannerRunResult = {
    vulnerabilities: DockerVulnerabilityEntry[]
    scannerResult: DockerImageScannerResult
    layerEfficiency: DockerImageLayerEfficiency | null
}

export type ScannerRunProgressOptions = {
    onEvent?: (event: DockerImageSecurityScanEvent) => void
    imageId?: string
}

export type ScannerExecutionResult = {
    scanner: 'trivy' | 'grype' | 'dive'
    exitCode: number
    output: string
    durationMs: number
    executedAt: string
}

export type ScannerExecutionConfig = {
    scanner: 'trivy' | 'grype' | 'dive'
    image: string
    command: string[]
}

export type ScannerExecutionProgressOptions = {
    onLogLine?: (line: string) => void
    onPullLogLine?: (line: string) => void
}
