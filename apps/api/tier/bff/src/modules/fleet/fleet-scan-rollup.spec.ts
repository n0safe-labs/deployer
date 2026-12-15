import { describe, expect, it } from 'vitest'

import type { FleetImageScanPolicy } from '@deployer/bff-contracts'

import {
    buildFleetImageScanRollup,
    type BuildFleetImageScanRollupInput,
    type ScanRollupScanRow,
} from './fleet-scan-rollup'

const NOW = Date.parse('2026-12-15T12:00:00.000Z')
const HOUR = 60 * 60 * 1000

const POLICY: FleetImageScanPolicy = {
    rescanEnabled: true,
    rescanMaxAgeHours: 24,
    historyRetentionDays: 30,
    historyMaxEntriesPerImage: 50,
    updatedAt: null,
    updatedBy: null,
}

function input(
    over: Partial<BuildFleetImageScanRollupInput> = {}
): BuildFleetImageScanRollupInput {
    return {
        generatedAt: new Date(NOW).toISOString(),
        policy: POLICY,
        lifecycle: [],
        scans: [],
        now: NOW,
        ...over,
    }
}

function scan(over: Partial<ScanRollupScanRow> = {}): ScanRollupScanRow {
    return {
        imageIdentifierNormalized: 'repo/api:1',
        imageGeneration: 1,
        scanStatus: 'completed',
        vulnerabilities: [],
        scanSummary: { scanners: [{ scanner: 'trivy', status: 'completed' }] },
        lastUpdated: new Date(NOW - HOUR),
        ...over,
    }
}

describe('buildFleetImageScanRollup', () => {
    it('reports zeros and null lastScanAt for an empty fleet', () => {
        const rollup = buildFleetImageScanRollup(input())
        expect(rollup.totals).toEqual({
            images: 0,
            scanned: 0,
            stale: 0,
            unscanned: 0,
            unavailable: 0,
        })
        expect(rollup.findings.total).toBe(0)
        expect(rollup.affectedImages.total).toBe(0)
        expect(rollup.lastScanAt).toBeNull()
        expect(rollup.policy).toBe(POLICY)
    })

    it('counts fresh completed scans as scanned and ages over the threshold as stale', () => {
        const rollup = buildFleetImageScanRollup(
            input({
                lifecycle: [
                    { imageIdentifierNormalized: 'a', currentGeneration: 1 },
                    { imageIdentifierNormalized: 'b', currentGeneration: 1 },
                ],
                scans: [
                    scan({
                        imageIdentifierNormalized: 'a',
                        lastUpdated: new Date(NOW - HOUR),
                    }),
                    scan({
                        imageIdentifierNormalized: 'b',
                        lastUpdated: new Date(NOW - 25 * HOUR),
                    }),
                ],
            })
        )
        expect(rollup.totals).toEqual({
            images: 2,
            scanned: 1,
            stale: 1,
            unscanned: 0,
            unavailable: 0,
        })
        expect(rollup.lastScanAt).toBe(new Date(NOW - HOUR).toISOString())
    })

    it('marks an image with no scan or a mismatched generation as unscanned', () => {
        const rollup = buildFleetImageScanRollup(
            input({
                lifecycle: [
                    { imageIdentifierNormalized: 'a', currentGeneration: 1 },
                    { imageIdentifierNormalized: 'b', currentGeneration: 2 },
                ],
                scans: [
                    scan({
                        imageIdentifierNormalized: 'b',
                        imageGeneration: 1,
                    }),
                ],
            })
        )
        expect(rollup.totals.unscanned).toBe(2)
        expect(rollup.totals.scanned).toBe(0)
    })

    it('never claims clean when scan errored or no vulnerability scanner completed', () => {
        const rollup = buildFleetImageScanRollup(
            input({
                lifecycle: [
                    { imageIdentifierNormalized: 'a', currentGeneration: 1 },
                    { imageIdentifierNormalized: 'b', currentGeneration: 1 },
                    { imageIdentifierNormalized: 'c', currentGeneration: 1 },
                ],
                scans: [
                    scan({
                        imageIdentifierNormalized: 'a',
                        scanStatus: 'error',
                    }),
                    scan({
                        imageIdentifierNormalized: 'b',
                        scanSummary: {
                            scanners: [
                                { scanner: 'dive', status: 'completed' },
                            ],
                        },
                    }),
                    scan({
                        imageIdentifierNormalized: 'c',
                        scanSummary: {
                            scanners: [
                                { scanner: 'trivy', status: 'failed' },
                                { scanner: 'grype', status: 'unavailable' },
                            ],
                        },
                    }),
                ],
            })
        )
        expect(rollup.totals).toEqual({
            images: 3,
            scanned: 0,
            stale: 0,
            unscanned: 0,
            unavailable: 3,
        })
        expect(rollup.findings.total).toBe(0)
    })

    it('counts findings and affected images only from scanned or stale images', () => {
        const rollup = buildFleetImageScanRollup(
            input({
                lifecycle: [
                    { imageIdentifierNormalized: 'a', currentGeneration: 1 },
                    { imageIdentifierNormalized: 'b', currentGeneration: 1 },
                    { imageIdentifierNormalized: 'c', currentGeneration: 1 },
                ],
                scans: [
                    scan({
                        imageIdentifierNormalized: 'a',
                        vulnerabilities: [
                            { severity: 'critical' },
                            { severity: 'HIGH' },
                            { severity: 'unknown-level' },
                        ],
                    }),
                    scan({
                        imageIdentifierNormalized: 'b',
                        lastUpdated: new Date(NOW - 48 * HOUR),
                        vulnerabilities: [
                            { severity: 'high' },
                            { severity: 'low' },
                        ],
                    }),
                    scan({
                        imageIdentifierNormalized: 'c',
                        scanStatus: 'error',
                        vulnerabilities: [{ severity: 'critical' }],
                    }),
                ],
            })
        )
        expect(rollup.findings).toEqual({
            critical: 1,
            high: 2,
            medium: 0,
            low: 1,
            unknown: 1,
            total: 5,
        })
        expect(rollup.affectedImages).toEqual({
            critical: 1,
            high: 2,
            medium: 0,
            low: 1,
            total: 2,
        })
    })

    it('takes the latest row for the matching generation and max lastUpdated overall', () => {
        const rollup = buildFleetImageScanRollup(
            input({
                lifecycle: [
                    { imageIdentifierNormalized: 'a', currentGeneration: 2 },
                ],
                scans: [
                    scan({
                        imageIdentifierNormalized: 'a',
                        imageGeneration: 2,
                        lastUpdated: new Date(NOW - 5 * HOUR),
                        scanStatus: 'error',
                    }),
                    scan({
                        imageIdentifierNormalized: 'a',
                        imageGeneration: 2,
                        lastUpdated: new Date(NOW - HOUR),
                    }),
                    // Older generation's newer timestamp still counts for lastScanAt.
                    scan({
                        imageIdentifierNormalized: 'a',
                        imageGeneration: 1,
                        lastUpdated: new Date(NOW - 1000),
                    }),
                ],
            })
        )
        expect(rollup.totals.scanned).toBe(1)
        expect(rollup.lastScanAt).toBe(new Date(NOW - 1000).toISOString())
    })
})
