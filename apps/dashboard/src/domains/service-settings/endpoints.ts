'use client'

import { orpc } from '@/lib/orpc'

/**
 * Flat aliases for the service-settings procedures, under their actual
 * op names on the `services` router: the registry read (`settings`),
 * its only writer (`patchSettings`), the impact prediction
 * (`settingsImpact`) and the provenance read (`explainSetting`).
 */
export const serviceSettingsEndpoints = {
    settings: orpc.services.settings,
    patchSettings: orpc.services.patchSettings,
    settingsImpact: orpc.services.settingsImpact,
    explainSetting: orpc.services.explainSetting,
} as const

export type ServiceSettingsEndpoints = typeof serviceSettingsEndpoints
