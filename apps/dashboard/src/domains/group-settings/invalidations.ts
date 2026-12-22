'use client'

import { defineInvalidations } from '@/lib/query/invalidation/invalidation'

import { groupSettingsEndpoints } from './endpoints'

/**
 * The hand-written keys these hooks used before (`['group-settings', …]`,
 * `['project-resource-config', …]`) never matched the oRPC query keys of
 * the reads, so they invalidated nothing. The procedure keys below are the
 * reads those keys meant: broad per-procedure, so every group/environment
 * view of the patched settings (and every config of the project) refetches.
 */
export const groupSettingsInvalidations = defineInvalidations(
    groupSettingsEndpoints,
    {
        resourceConfigUpdate: ({ keys }) => [keys.resourceConfigRead()],
        groupSettingsPatch: ({ keys }) => [
            keys.groupSettingsRead(),
            keys.groupSettingsViolations(),
        ],
    }
)
