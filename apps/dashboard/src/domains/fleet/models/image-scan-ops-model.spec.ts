import { describe, expect, it } from 'vitest'

import type {
    FleetImageScanPolicy,
    FleetImageScanRollup,
} from '@deployer/bff-contracts'

import {
    eventRetentionError,
    imageScanUnavailableInfo,
    parseEventRetentionDays,
    scanPolicyDraftEqualsPolicy,
    scanPolicyDraftErrors,
    scanPolicyDraftFromPolicy,
    scanPolicyFromDraft,
    scanRollupHasCleanCaveat,
} from './image-scan-ops-model'

const POLICY: FleetImageScanPolicy = {
    rescanEnabled: true,
    rescanMaxAgeHours: 168,
    historyRetentionDays: 30,
    historyMaxEntriesPerImage: 50,
    updatedAt: null,
    updatedBy: null,
}

function rollup(
    over: Partial<FleetImageScanRollup['totals']> = {}
): FleetImageScanRollup {
    return {
        generatedAt: '2026-12-15T10:00:00.000Z',
        policy: POLICY,
        totals: {
            images: 2,
            scanned: 2,
            stale: 0,
            unscanned: 0,
            unavailable: 0,
            ...over,
        },
        findings: {
            critical: 0,
            high: 0,
            medium: 0,
            low: 0,
            unknown: 0,
            total: 0,
        },
        affectedImages: {
            critical: 0,
            high: 0,
            medium: 0,
            low: 0,
            total: 0,
        },
        lastScanAt: null,
    }
}

describe('imageScanUnavailableInfo', () => {
    it('reads the typed IMAGE_SCAN_UNAVAILABLE payload', () => {
        expect(
            imageScanUnavailableInfo({
                code: 'IMAGE_SCAN_UNAVAILABLE',
                data: {
                    dependency: 'scan-tables',
                    reason: 'relation missing',
                },
            })
        ).toEqual({ dependency: 'scan-tables', reason: 'relation missing' })
    })

    it('returns null for unrelated or malformed errors', () => {
        expect(imageScanUnavailableInfo(new Error('boom'))).toBeNull()
        expect(
            imageScanUnavailableInfo({
                code: 'IMAGE_SCAN_UNAVAILABLE',
                data: { dependency: 'nope', reason: 'x' },
            })
        ).toBeNull()
    })
})

describe('event retention validation', () => {
    it('accepts 1..365 integers only', () => {
        expect(parseEventRetentionDays('7')).toBe(7)
        expect(parseEventRetentionDays('365')).toBe(365)
        expect(parseEventRetentionDays('0')).toBeNull()
        expect(parseEventRetentionDays('366')).toBeNull()
        expect(parseEventRetentionDays('1.5')).toBeNull()
        expect(eventRetentionError('7')).toBeUndefined()
        expect(eventRetentionError('nope')).toContain('1 to 365')
    })
})

describe('scan policy draft validation', () => {
    it('round-trips a policy draft and reports bound errors', () => {
        const draft = scanPolicyDraftFromPolicy(POLICY)
        expect(scanPolicyDraftErrors(draft)).toEqual({})
        expect(scanPolicyFromDraft(draft)).toEqual({
            rescanEnabled: true,
            rescanMaxAgeHours: 168,
            historyRetentionDays: 30,
            historyMaxEntriesPerImage: 50,
        })
        expect(scanPolicyDraftEqualsPolicy(draft, POLICY)).toBe(true)

        const bad = {
            ...draft,
            rescanMaxAgeHours: '8761',
            historyRetentionDays: '0',
            historyMaxEntriesPerImage: 'abc',
        }
        expect(Object.keys(scanPolicyDraftErrors(bad)).sort()).toEqual([
            'historyMaxEntriesPerImage',
            'historyRetentionDays',
            'rescanMaxAgeHours',
        ])
        expect(scanPolicyFromDraft(bad)).toBeNull()
        expect(
            scanPolicyDraftEqualsPolicy(
                { ...draft, rescanEnabled: false },
                POLICY
            )
        ).toBe(false)
    })
})

describe('scanRollupHasCleanCaveat', () => {
    it('flags unscanned or unavailable images as not clean', () => {
        expect(scanRollupHasCleanCaveat(rollup())).toBe(false)
        expect(scanRollupHasCleanCaveat(rollup({ unscanned: 1 }))).toBe(true)
        expect(scanRollupHasCleanCaveat(rollup({ unavailable: 1 }))).toBe(true)
    })
})
