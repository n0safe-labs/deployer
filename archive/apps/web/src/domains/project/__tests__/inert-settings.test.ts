import { describe, expect, it } from 'vitest'

import {
    INERT_SETTINGS,
    INERT_SETTING_IDS,
    inertSetting,
    NOT_ENFORCED_LABEL,
} from '../inert-settings'

describe('inert settings registry', () => {
    it('has one entry per id, each with a non-empty reason', () => {
        expect(INERT_SETTING_IDS.length).toBe(
            Object.keys(INERT_SETTINGS).length
        )
        for (const id of INERT_SETTING_IDS) {
            const entry = inertSetting(id)
            expect(entry.id).toBe(id)
            expect(entry.label.trim().length).toBeGreaterThan(0)
            expect(entry.reason.trim().length).toBeGreaterThan(0)
            // The badge says the same thing everywhere.
            expect(NOT_ENFORCED_LABEL).toBe('Not enforced yet')
        }
    })

    it('keeps the id list stable and unique', () => {
        expect(new Set(INERT_SETTING_IDS).size).toBe(INERT_SETTING_IDS.length)
        expect(INERT_SETTING_IDS).toContain('security.enableBasicAuth')
        expect(INERT_SETTING_IDS).toContain('resources.maxServicesPerProject')
        expect(INERT_SETTING_IDS).toContain('provider.webhookEnabled')
    })
})
