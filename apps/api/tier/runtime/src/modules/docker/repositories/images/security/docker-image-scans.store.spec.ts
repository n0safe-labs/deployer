import { describe, expect, it } from 'vitest'

import {
    DEFAULT_IMAGE_SCAN_POLICY,
    sanitizeImageScanPolicy,
} from './docker-image-scans.store'

describe('image scan policy', () => {
    it('returns defaults when the policy row is absent', () => {
        expect(sanitizeImageScanPolicy(null)).toEqual(DEFAULT_IMAGE_SCAN_POLICY)
        expect(DEFAULT_IMAGE_SCAN_POLICY).toEqual({
            rescanEnabled: true,
            rescanMaxAgeHours: 168,
            historyRetentionDays: 30,
            historyMaxEntriesPerImage: 50,
            updatedBy: null,
            updatedAt: null,
        })
    })

    it('sanitises out-of-range and non-integer bounds back to defaults', () => {
        const at = new Date('2026-12-15T00:00:00.000Z')
        expect(
            sanitizeImageScanPolicy({
                rescanEnabled: false,
                rescanMaxAgeHours: 0,
                historyRetentionDays: 9999,
                historyMaxEntriesPerImage: Number.NaN,
                updatedBy: 'operator-1',
                updatedAt: at,
            })
        ).toEqual({
            rescanEnabled: false,
            rescanMaxAgeHours: 168,
            historyRetentionDays: 30,
            historyMaxEntriesPerImage: 50,
            updatedBy: 'operator-1',
            updatedAt: at,
        })
    })

    it('reads valid bounded values and falls back for a non-boolean flag', () => {
        expect(
            sanitizeImageScanPolicy({
                rescanEnabled: 'yes',
                rescanMaxAgeHours: 8760,
                historyRetentionDays: 3650,
                historyMaxEntriesPerImage: 1000,
                updatedBy: 42,
                updatedAt: null,
            })
        ).toEqual({
            rescanEnabled: true,
            rescanMaxAgeHours: 8760,
            historyRetentionDays: 3650,
            historyMaxEntriesPerImage: 1000,
            updatedBy: null,
            updatedAt: null,
        })
        expect(sanitizeImageScanPolicy({})).toEqual(DEFAULT_IMAGE_SCAN_POLICY)
    })
})
