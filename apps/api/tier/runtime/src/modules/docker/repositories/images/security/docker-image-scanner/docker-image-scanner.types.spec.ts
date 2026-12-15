import { describe, expect, it } from 'vitest'

import type { DockerImageScannerResult } from '@deployer/contracts-entities'

import { deriveScanStatus } from './docker-image-scanner.types'

function result(
    scanner: DockerImageScannerResult['scanner'],
    status: DockerImageScannerResult['status'],
    error: string | null = null
): DockerImageScannerResult {
    return {
        scanner,
        status,
        findingsCount: 0,
        durationMs: 1,
        executedAt: '2026-01-01T00:00:00.000Z',
        error,
    }
}

describe('deriveScanStatus', () => {
    it('errors when every vulnerability scanner failed', () => {
        expect(
            deriveScanStatus([
                result('trivy', 'failed', 'exit_code_1'),
                result('grype', 'failed', 'exit_code_1'),
                result('dive', 'completed'),
            ])
        ).toBe('error')
    })

    it('errors when the vulnerability scanners could not run', () => {
        expect(
            deriveScanStatus([
                result('trivy', 'unavailable'),
                result('grype', 'failed', 'exit_code_1'),
                result('dive', 'failed'),
            ])
        ).toBe('error')
    })

    it('completes when one vulnerability scanner succeeded', () => {
        expect(
            deriveScanStatus([
                result('trivy', 'failed', 'exit_code_1'),
                result('grype', 'completed'),
                result('dive', 'failed'),
            ])
        ).toBe('completed')
    })

    it('errors when every vulnerability scanner was skipped (no scan targets)', () => {
        expect(
            deriveScanStatus([
                result('trivy', 'skipped', 'No scan targets available'),
                result('grype', 'skipped', 'No scan targets available'),
                result('dive', 'skipped', 'No scan targets available'),
            ])
        ).toBe('error')
    })

    it('errors when only Dive completed and the vulnerability scanners did not', () => {
        expect(
            deriveScanStatus([
                result('trivy', 'skipped', 'No scan targets available'),
                result('grype', 'unavailable', 'Docker unavailable: socket'),
                result('dive', 'completed'),
            ])
        ).toBe('error')
    })

    it('completes when one vulnerability scanner completed and the other was skipped', () => {
        expect(
            deriveScanStatus([
                result('trivy', 'completed'),
                result('grype', 'skipped', 'No scan targets available'),
                result('dive', 'failed'),
            ])
        ).toBe('completed')
    })

    it('keeps a completed scan completed when only Dive failed', () => {
        expect(
            deriveScanStatus([
                result('trivy', 'completed'),
                result('grype', 'completed'),
                result('dive', 'failed', 'exit_code_1'),
            ])
        ).toBe('completed')
    })

    it('errors when there are no scanner results at all', () => {
        expect(deriveScanStatus([])).toBe('error')
    })
})
