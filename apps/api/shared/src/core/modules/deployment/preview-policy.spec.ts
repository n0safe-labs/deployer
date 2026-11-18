import { describe, expect, it } from 'vitest'

import {
    PROJECT_PREVIEW_POLICY_BOUNDS,
    PROJECT_PREVIEW_POLICY_DEFAULTS,
} from '@deployer/contracts-entities'

import { resolvePreviewPolicy } from './preview-policy'

const defaults = {
    autoCleanupDays: PROJECT_PREVIEW_POLICY_DEFAULTS.autoCleanupDays,
    ttlHours: PROJECT_PREVIEW_POLICY_DEFAULTS.autoCleanupDays * 24,
    maxPreviews: PROJECT_PREVIEW_POLICY_DEFAULTS.maxPreviewEnvironments,
}

describe('resolvePreviewPolicy (PROJ-071)', () => {
    it('applies the shared defaults to a project that never saved the policy', () => {
        expect(resolvePreviewPolicy(null)).toEqual(defaults)
        expect(resolvePreviewPolicy({})).toEqual(defaults)
    })

    it('enforces the stored values: days become hours, the cap is the stored cap', () => {
        expect(
            resolvePreviewPolicy({
                autoCleanupDays: 3,
                maxPreviewEnvironments: 4,
            })
        ).toEqual({ autoCleanupDays: 3, ttlHours: 72, maxPreviews: 4 })
    })

    it('clamps a legacy out-of-range row to the schema bounds', () => {
        expect(
            resolvePreviewPolicy({
                autoCleanupDays: 0,
                maxPreviewEnvironments: 999,
            })
        ).toEqual({
            autoCleanupDays: PROJECT_PREVIEW_POLICY_BOUNDS.autoCleanupDays.min,
            ttlHours: PROJECT_PREVIEW_POLICY_BOUNDS.autoCleanupDays.min * 24,
            maxPreviews:
                PROJECT_PREVIEW_POLICY_BOUNDS.maxPreviewEnvironments.max,
        })
    })

    it('ignores a non-numeric value instead of enforcing NaN', () => {
        expect(
            resolvePreviewPolicy({
                autoCleanupDays: '14',
                maxPreviewEnvironments: null,
            })
        ).toEqual(defaults)
    })
})
