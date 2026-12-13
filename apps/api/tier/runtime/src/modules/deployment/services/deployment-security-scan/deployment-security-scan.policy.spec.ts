import { describe, expect, it } from 'vitest'

import type { SecurityScanPolicy } from '@deployer/contracts-entities'

import {
    countBlockingSecurityScanFindings,
    countSecurityScanFindings,
    DEFAULT_SECURITY_SCAN_POLICY,
    evaluateSecurityScan,
    isSecurityScanSeverityAtOrAbove,
    resolveSecurityScanPolicy,
} from './deployment-security-scan.policy'

const scanners = (
    trivy = 'completed',
    grype = 'completed',
    dive = 'completed'
) => [
    { scanner: 'trivy', status: trivy },
    { scanner: 'grype', status: grype },
    { scanner: 'dive', status: dive },
]

const policy = (
    overrides: Partial<SecurityScanPolicy> = {}
): SecurityScanPolicy => ({
    enabled: true,
    severityThreshold: 'high',
    failOnScannerError: true,
    ...overrides,
})

describe('disabled scan verdicts', () => {
    it('says why no scan ran instead of looking like a pass', () => {
        const verdict = evaluateSecurityScan({
            policy: policy({ enabled: false }),
            vulnerabilities: [],
            scanners: null,
            scannedAt: null,
            skipReason: 'This release did not seal an image-scan policy.',
        })

        expect(verdict.status).toBe('disabled')
        expect(verdict.metadata.skipReason).toBe(
            'This release did not seal an image-scan policy.'
        )
        expect(verdict.metadata.scannedAt).toBeNull()
    })

    it('names the default when the caller gives no reason', () => {
        const verdict = evaluateSecurityScan({
            policy: policy({ enabled: false }),
            vulnerabilities: [],
            scanners: null,
            scannedAt: null,
        })

        expect(verdict.metadata.skipReason).toContain('policy is off')
    })
})

describe('resolveSecurityScanPolicy', () => {
    it('treats an absent or unreadable row as the disabled default', () => {
        expect(resolveSecurityScanPolicy(undefined)).toEqual(
            DEFAULT_SECURITY_SCAN_POLICY
        )
        expect(resolveSecurityScanPolicy('nope')).toEqual(
            DEFAULT_SECURITY_SCAN_POLICY
        )
        expect(resolveSecurityScanPolicy(null)).toEqual(
            DEFAULT_SECURITY_SCAN_POLICY
        )
    })

    it('fills a partial row without discarding an explicit enable', () => {
        expect(resolveSecurityScanPolicy({ enabled: true })).toEqual({
            enabled: true,
            severityThreshold: 'high',
            failOnScannerError: true,
        })
    })

    it('falls back to high for an unknown threshold but keeps the gate enabled', () => {
        expect(
            resolveSecurityScanPolicy({
                enabled: true,
                severityThreshold: 'severe',
                failOnScannerError: false,
            })
        ).toEqual({
            enabled: true,
            severityThreshold: 'high',
            failOnScannerError: false,
        })
    })
})

describe('severity counting', () => {
    it('counts every known severity and folds an unknown severity into unknown', () => {
        const counts = countSecurityScanFindings([
            { severity: 'critical' },
            { severity: 'high' },
            { severity: 'high' },
            { severity: 'medium' },
            { severity: 'low' },
            { severity: 'negligible' },
            { severity: 'unknown' },
            { severity: 'severe' },
        ])

        expect(counts).toEqual({
            critical: 1,
            high: 2,
            medium: 1,
            low: 1,
            negligible: 1,
            unknown: 2,
        })
    })

    it('orders thresholds from critical down to unknown', () => {
        expect(isSecurityScanSeverityAtOrAbove('critical', 'high')).toBe(true)
        expect(isSecurityScanSeverityAtOrAbove('high', 'high')).toBe(true)
        expect(isSecurityScanSeverityAtOrAbove('medium', 'high')).toBe(false)
        expect(isSecurityScanSeverityAtOrAbove('unknown', 'negligible')).toBe(
            false
        )
        expect(
            countBlockingSecurityScanFindings(
                {
                    critical: 1,
                    high: 2,
                    medium: 3,
                    low: 4,
                    negligible: 5,
                    unknown: 6,
                },
                'high'
            )
        ).toBe(3)
        expect(
            countBlockingSecurityScanFindings(
                {
                    critical: 1,
                    high: 2,
                    medium: 3,
                    low: 4,
                    negligible: 5,
                    unknown: 6,
                },
                'negligible'
            )
        ).toBe(15)
    })
})

describe('evaluateSecurityScan', () => {
    it('skips everything when the policy is disabled', () => {
        const verdict = evaluateSecurityScan({
            policy: {
                ...DEFAULT_SECURITY_SCAN_POLICY,
                severityThreshold: 'high',
            },
            vulnerabilities: [{ severity: 'critical' }],
            scanners: scanners(),
            scannedAt: '2026-11-17T10:00:00.000Z',
        })

        expect(verdict.status).toBe('disabled')
        expect(verdict.reason).toBeNull()
        expect(verdict.metadata).toMatchObject({
            status: 'disabled',
            scannedAt: null,
            totalFindings: 0,
            scanners: [],
            counts: { critical: 0, high: 0, medium: 0, low: 0 },
        })
    })

    it('passes a completed scan with nothing at the threshold', () => {
        const verdict = evaluateSecurityScan({
            policy: policy(),
            vulnerabilities: [{ severity: 'medium' }],
            scanners: scanners(),
            scannedAt: '2026-11-17T10:00:00.000Z',
        })

        expect(verdict.status).toBe('passed')
        expect(verdict.reason).toBeNull()
        expect(verdict.metadata).toMatchObject({
            status: 'passed',
            threshold: 'high',
            totalFindings: 1,
            counts: { medium: 1 },
            scanners: ['trivy', 'grype', 'dive'],
        })
    })

    it('blocks findings at or above the threshold and names counts, threshold and scanners', () => {
        const verdict = evaluateSecurityScan({
            policy: policy({ severityThreshold: 'high' }),
            vulnerabilities: [
                { severity: 'critical' },
                { severity: 'high' },
                { severity: 'low' },
            ],
            scanners: scanners(),
            scannedAt: '2026-11-17T10:00:00.000Z',
        })

        expect(verdict.status).toBe('blocked')
        expect(verdict.reason).toContain("'high'")
        expect(verdict.reason).toContain('critical 1')
        expect(verdict.reason).toContain('high 1')
        expect(verdict.reason).toContain('trivy')
        expect(verdict.metadata.counts).toEqual({
            critical: 1,
            high: 1,
            medium: 0,
            low: 1,
            negligible: 0,
            unknown: 0,
        })
    })

    it('blocks a scanner failure when the policy fails on scanner errors', () => {
        const verdict = evaluateSecurityScan({
            policy: policy(),
            vulnerabilities: [],
            scanners: scanners('failed'),
            scannedAt: '2026-11-17T10:00:00.000Z',
        })

        expect(verdict.status).toBe('blocked')
        expect(verdict.reason).toContain('trivy')
        expect(verdict.reason).toContain('blocked on scanner errors')
    })

    it('warns and continues on a scanner failure when the policy allows it', () => {
        const verdict = evaluateSecurityScan({
            policy: policy({ failOnScannerError: false }),
            vulnerabilities: [],
            scanners: scanners('failed'),
            scannedAt: '2026-11-17T10:00:00.000Z',
        })

        expect(verdict.status).toBe('warning')
        expect(verdict.reason).toContain('trivy')
        expect(verdict.metadata).toMatchObject({
            status: 'warning',
            scanners: ['trivy', 'grype', 'dive'],
        })
    })

    it('still blocks on findings when a scanner also failed', () => {
        const verdict = evaluateSecurityScan({
            policy: policy({ failOnScannerError: false }),
            vulnerabilities: [{ severity: 'critical' }],
            scanners: scanners('failed'),
            scannedAt: '2026-11-17T10:00:00.000Z',
        })

        expect(verdict.status).toBe('blocked')
        expect(verdict.reason).toContain('critical 1')
        expect(verdict.reason).toContain('incomplete')
    })

    it('treats missing vulnerability-scanner reports as an incomplete scan', () => {
        const verdict = evaluateSecurityScan({
            policy: policy({ failOnScannerError: false }),
            vulnerabilities: [],
            scanners: [{ scanner: 'trivy', status: 'completed' }],
            scannedAt: '2026-11-17T10:00:00.000Z',
        })

        expect(verdict.status).toBe('warning')
        expect(verdict.reason).toContain('grype')
    })

    it('ignores a dive-only failure: it is not a vulnerability source', () => {
        const verdict = evaluateSecurityScan({
            policy: policy(),
            vulnerabilities: [],
            scanners: scanners('completed', 'completed', 'failed'),
            scannedAt: '2026-11-17T10:00:00.000Z',
        })

        expect(verdict.status).toBe('passed')
    })

    it('treats an invocation error as a scanner failure', () => {
        const blocked = evaluateSecurityScan({
            policy: policy(),
            vulnerabilities: [],
            scanners: null,
            scannedAt: null,
            invocationFailed: true,
        })
        expect(blocked.status).toBe('blocked')
        expect(blocked.reason).toContain('could not be invoked')

        const warning = evaluateSecurityScan({
            policy: policy({ failOnScannerError: false }),
            vulnerabilities: [],
            scanners: null,
            scannedAt: null,
            invocationFailed: true,
        })
        expect(warning.status).toBe('warning')
    })
})
