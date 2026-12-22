'use client'

import { orpc } from '@/lib/orpc'

/** Flat alias record for every operation the group-settings hooks call. */
export const groupSettingsEndpoints = {
    resourceConfigRead: orpc.projects.resourceConfig.read,
    resourceConfigUpdate: orpc.projects.resourceConfig.update,
    groupSettingsRead: orpc.groups.settings.read,
    groupSettingsPatch: orpc.groups.settings.patch,
    groupSettingsExplain: orpc.groups.settings.explain,
    groupSettingsViolations: orpc.groups.settings.violations,
} as const

export type GroupSettingsEndpoints = typeof groupSettingsEndpoints
