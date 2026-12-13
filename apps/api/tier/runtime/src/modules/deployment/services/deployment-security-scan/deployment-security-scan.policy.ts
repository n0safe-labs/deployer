import { isRecord } from '@n0safe-labs/type-guards'

import {
    securityScanSeveritySchema,
    type SecurityScanMetadata,
    type SecurityScanPolicy,
    type SecurityScanSeverity,
    type SecurityScanSeverityCounts,
    type SecurityScanStatus,
} from '@deployer/contracts-entities'

/**
 * FEAT-067: the pure half of the image-scan gate.
 *
 * The workflow owns the scan invocation and the row writes; this module owns
 * only the decision and the metadata it records. It never receives, keeps or
 * formats a vulnerability description, a package name or a secret value: the
 * gate reasons about severities and counts.
 */

/** Severest first. The order is the ranking: a threshold includes every severity above it. */
export const SECURITY_SCAN_SEVERITIES: readonly SecurityScanSeverity[] = [
    'critical',
    'high',
    'medium',
    'low',
    'negligible',
    'unknown',
]

const SEVERITY_RANK: Readonly<Record<SecurityScanSeverity, number>> = {
    critical: 6,
    high: 5,
    medium: 4,
    low: 3,
    negligible: 2,
    unknown: 1,
}

/**
 * The policy an UNCONFIGURED service runs with: the scan is off.
 *
 * This is a deliberate opt-in, not a safe default dressed up as a scan: a
 * release with this policy records `disabled` and says so, it never reports a
 * pass. `skipReason` on the verdict distinguishes "the operator turned the scan
 * off" from "this release predates the policy", which are different answers.
 */
export const DEFAULT_SECURITY_SCAN_POLICY: SecurityScanPolicy = Object.freeze({
    enabled: false,
    severityThreshold: 'high',
    failOnScannerError: true,
})

/**
 * Normalize a stored `builderConfig.securityScan` value.
 *
 * An absent field is the disabled default. A partial or hand-edited row keeps
 * its intent: an explicit `enabled: true` is never silently turned off because
 * another member is malformed; the threshold falls back to `high` and an
 * absent `failOnScannerError` keeps the safe `true`.
 */
export function resolveSecurityScanPolicy(value: unknown): SecurityScanPolicy {
    if (!isRecord(value)) return { ...DEFAULT_SECURITY_SCAN_POLICY }
    const threshold = securityScanSeveritySchema.safeParse(
        value.severityThreshold
    )
    return {
        enabled: value.enabled === true,
        severityThreshold: threshold.success
            ? threshold.data
            : DEFAULT_SECURITY_SCAN_POLICY.severityThreshold,
        failOnScannerError:
            typeof value.failOnScannerError === 'boolean'
                ? value.failOnScannerError
                : DEFAULT_SECURITY_SCAN_POLICY.failOnScannerError,
    }
}

export function emptySecurityScanCounts(): SecurityScanSeverityCounts {
    return {
        critical: 0,
        high: 0,
        medium: 0,
        low: 0,
        negligible: 0,
        unknown: 0,
    }
}

/** Count findings by severity; a severity this contract does not know counts as `unknown`. */
export function countSecurityScanFindings(
    vulnerabilities: readonly { readonly severity: string }[]
): SecurityScanSeverityCounts {
    const counts = emptySecurityScanCounts()
    for (const vulnerability of vulnerabilities) {
        const parsed = securityScanSeveritySchema.safeParse(
            vulnerability.severity
        )
        counts[parsed.success ? parsed.data : 'unknown'] += 1
    }
    return counts
}

/** Whether a finding is at or above the threshold (a threshold includes itself). */
export function isSecurityScanSeverityAtOrAbove(
    severity: SecurityScanSeverity,
    threshold: SecurityScanSeverity
): boolean {
    return SEVERITY_RANK[severity] >= SEVERITY_RANK[threshold]
}

/** Findings that would block a release under this threshold. */
export function countBlockingSecurityScanFindings(
    counts: SecurityScanSeverityCounts,
    threshold: SecurityScanSeverity
): number {
    return SECURITY_SCAN_SEVERITIES.reduce(
        (total, severity) =>
            isSecurityScanSeverityAtOrAbove(severity, threshold)
                ? total + counts[severity]
                : total,
        0
    )
}

/** One scanner's report, reduced to the two facts the gate may rely on. */
export type SecurityScanScannerReport = {
    readonly scanner: string
    readonly status: string
}

export type SecurityScanEvaluationInput = {
    readonly policy: SecurityScanPolicy
    /** Severities only; the caller never hands descriptions to the policy. */
    readonly vulnerabilities: readonly { readonly severity: string }[]
    /** `null` when the scanner produced no usable summary. */
    readonly scanners: readonly SecurityScanScannerReport[] | null
    readonly scannedAt: string | null
    /** True when invoking the scanner threw, as opposed to a scanner reporting failure. */
    readonly invocationFailed?: boolean
    /**
     * Why no scan ran. Present only on a disabled verdict, so the row and the
     * release screen can distinguish an opted-out policy from a release that
     * never sealed one. Never contains a vulnerability detail.
     */
    readonly skipReason?: string
}

export type SecurityScanEvaluation = {
    readonly status: SecurityScanStatus
    readonly metadata: SecurityScanMetadata
    /** The actionable error for `blocked`/`warning`; null when nothing needs saying. */
    readonly reason: string | null
}

const VULNERABILITY_SCANNERS = new Set(['trivy', 'grype'])

function uniqueScannerNames(
    scanners: readonly SecurityScanScannerReport[]
): string[] {
    const names: string[] = []
    for (const scanner of scanners) {
        const name = scanner.scanner.trim()
        if (name !== '' && !names.includes(name)) names.push(name)
    }
    return names
}

/**
 * The scanners whose report means the vulnerability scan is unreliable. Dive is
 * a layer-efficiency scanner, not a vulnerability source, so its failure does
 * not make the CVE answer incomplete. A summary that names neither vulnerability
 * scanner is incomplete even when it says nothing failed.
 */
function failedVulnerabilityScanners(
    scanners: readonly SecurityScanScannerReport[] | null,
    invocationFailed: boolean
): string[] {
    if (invocationFailed) return ['scanner']
    const reports = scanners?.filter((scanner) =>
        VULNERABILITY_SCANNERS.has(scanner.scanner)
    )
    if (reports === undefined || reports.length < VULNERABILITY_SCANNERS.size) {
        return [...VULNERABILITY_SCANNERS].filter(
            (name) => !reports?.some((report) => report.scanner === name)
        )
    }
    return reports
        .filter((report) => report.status !== 'completed')
        .map((report) => report.scanner)
}

function formatCounts(counts: SecurityScanSeverityCounts): string {
    return SECURITY_SCAN_SEVERITIES.filter((severity) => counts[severity] > 0)
        .map((severity) => `${severity} ${String(counts[severity])}`)
        .join(', ')
}

/**
 * Decide one release's verdict from the policy and the scan facts.
 *
 * - disabled: no scan, no block;
 * - any finding at/above the threshold: blocked, even if a scanner also failed
 *   (the findings we did see are already enough);
 * - an incomplete scan: blocked when `failOnScannerError`, otherwise a warning;
 * - otherwise: passed.
 */
export function evaluateSecurityScan(
    input: SecurityScanEvaluationInput
): SecurityScanEvaluation {
    const { policy } = input
    const counts = countSecurityScanFindings(input.vulnerabilities)
    const scannerReports = input.scanners ?? null
    const scanners =
        scannerReports === null ? [] : uniqueScannerNames(scannerReports)
    const totalFindings = SECURITY_SCAN_SEVERITIES.reduce(
        (total, severity) => total + counts[severity],
        0
    )

    if (!policy.enabled) {
        return {
            status: 'disabled',
            metadata: {
                status: 'disabled',
                scannedAt: null,
                threshold: policy.severityThreshold,
                counts: emptySecurityScanCounts(),
                totalFindings: 0,
                scanners: [],
                failOnScannerError: policy.failOnScannerError,
                skipReason:
                    input.skipReason ??
                    'The image security scan policy is off for this service.',
            },
            reason: null,
        }
    }

    const blockingFindings = countBlockingSecurityScanFindings(
        counts,
        policy.severityThreshold
    )
    const failedScanners = failedVulnerabilityScanners(
        scannerReports,
        input.invocationFailed === true
    )
    const scannerFailure = failedScanners.length > 0
    const base = {
        scannedAt: input.scannedAt,
        threshold: policy.severityThreshold,
        counts,
        totalFindings,
        scanners,
        failOnScannerError: policy.failOnScannerError,
    } as const

    const findingsMessage =
        blockingFindings > 0
            ? `${String(blockingFindings)} finding${blockingFindings === 1 ? '' : 's'} at or above '${policy.severityThreshold}' (${formatCounts(counts)})`
            : null
    const scannerMessage = scannerFailure
        ? failedScanners[0] === 'scanner'
            ? 'the image scanner could not be invoked'
            : `scanner${failedScanners.length === 1 ? '' : 's'} ${failedScanners.join(', ')} did not complete`
        : null

    if (findingsMessage !== null) {
        const scannerNote =
            scannerMessage === null
                ? ''
                : ` ${scannerMessage}; the scan is incomplete.`
        const scannerList =
            scanners.length === 0 ? '' : ` Scanners: ${scanners.join(', ')}.`
        return {
            status: 'blocked',
            metadata: {
                status: 'blocked',
                ...base,
            },
            reason: `Image security scan blocked this release: ${findingsMessage} in '${policy.severityThreshold}' policy terms.${scannerNote}${scannerList} Raise the threshold or fix the findings to deploy.`,
        }
    }

    if (scannerMessage !== null) {
        if (policy.failOnScannerError) {
            return {
                status: 'blocked',
                metadata: {
                    status: 'blocked',
                    ...base,
                },
                reason: `Image security scan blocked this release: ${scannerMessage}. The policy is blocked on scanner errors; re-run the scan, fix the scanner, or turn that option off to deploy with a warning.`,
            }
        }
        return {
            status: 'warning',
            metadata: {
                status: 'warning',
                ...base,
            },
            reason: `Image security scan did not complete: ${scannerMessage}. The release continued because fail-on-scanner-error is off; its findings may be incomplete.`,
        }
    }

    return {
        status: 'passed',
        metadata: {
            status: 'passed',
            ...base,
        },
        reason: null,
    }
}

/**
 * The explicit "no scan ran" verdict with a reason.
 *
 * Used where a scan is deliberately not attempted (an automatic restore that
 * must not block on a scanner, a release that never sealed a policy). It is a
 * disabled scan with `skipReason`, never a passed scan.
 */
export function skippedSecurityScan(reason: string): SecurityScanEvaluation {
    return evaluateSecurityScan({
        policy: DEFAULT_SECURITY_SCAN_POLICY,
        vulnerabilities: [],
        scanners: null,
        scannedAt: null,
        skipReason: reason,
    })
}
