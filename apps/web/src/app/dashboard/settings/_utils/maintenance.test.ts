import { describe, expect, it } from 'vitest'

import {
    ENFORCED_RETENTION_FIELDS,
    formatBytes,
    isRetentionFieldEnforced,
    NOT_ENFORCED_LABEL,
    retentionRows,
    summarizeDiskUsage,
} from './maintenance'

describe('retentionRows', () => {
    it('labels every stored field "Not enforced yet" by default', () => {
        const rows = retentionRows({
            maxSuccessfulDeployments: 5,
            keepArtifacts: true,
            autoCleanup: true,
            cleanupSchedule: '0 3 * * *',
        })

        expect(ENFORCED_RETENTION_FIELDS).toEqual([
            'maxSuccessfulDeployments',
            'keepArtifacts',
            'autoCleanup',
        ])
        expect(NOT_ENFORCED_LABEL).toBe('Not enforced yet')
        expect(rows.map((row) => row.id)).toEqual([
            'maxSuccessfulDeployments',
            'keepArtifacts',
            'autoCleanup',
            'cleanupSchedule',
        ])
        expect(
            rows.map((row) => [row.id, row.enforced] as const)
        ).toEqual([
            ['maxSuccessfulDeployments', true],
            ['keepArtifacts', true],
            ['autoCleanup', true],
            ['cleanupSchedule', false],
        ])
        expect(rows.map((row) => row.value)).toEqual([
            '5',
            'On',
            'On',
            '0 3 * * *',
        ])
    })

    it('marks only the fields an executor actually enforces', () => {
        const rows = retentionRows({ autoCleanup: true }, ['autoCleanup'])

        expect(rows.find((row) => row.id === 'autoCleanup')?.enforced).toBe(
            true
        )
        expect(
            rows
                .filter((row) => row.id !== 'autoCleanup')
                .every((row) => !row.enforced)
        ).toBe(true)
        expect(isRetentionFieldEnforced('autoCleanup', ['autoCleanup'])).toBe(
            true
        )
        expect(isRetentionFieldEnforced('keepArtifacts', ['autoCleanup'])).toBe(
            false
        )
    })

    it('shows unset fields as an em dash instead of inventing a default', () => {
        const rows = retentionRows(null)
        expect(rows.map((row) => row.value)).toEqual(['—', '—', '—', '—'])
        expect(retentionRows({ keepArtifacts: false })[1]?.value).toBe('Off')
    })
})

describe('summarizeDiskUsage', () => {
    it('counts unused images and volumes as reclaimable', () => {
        const usage = summarizeDiskUsage({
            images: [
                { id: 'a', sizeBytes: 1024 },
                { id: 'b', sizeBytes: 2048 },
                { id: 'c', sizeBytes: null },
            ],
            volumes: [
                { sizeBytes: 512, usedByContainerIds: ['one'] },
                { sizeBytes: 256, usedByContainerIds: [] },
            ],
            containers: [{ imageId: 'a' }],
        })

        expect(usage.imageBytes).toBe(3072)
        expect(usage.imagesWithoutSize).toBe(1)
        expect(usage.unusedImageCount).toBe(2)
        expect(usage.unusedImageBytes).toBe(2048)
        expect(usage.unusedVolumeCount).toBe(1)
        expect(usage.unusedVolumeBytes).toBe(256)
        expect(usage.reclaimableBytes).toBe(2304)
    })
})

describe('formatBytes', () => {
    it('formats byte counts without pretending precision', () => {
        expect(formatBytes(0)).toBe('0 B')
        expect(formatBytes(1024)).toBe('1.0 KB')
        expect(formatBytes(1536)).toBe('1.5 KB')
        expect(formatBytes(5 * 1024 * 1024)).toBe('5.0 MB')
    })
})
