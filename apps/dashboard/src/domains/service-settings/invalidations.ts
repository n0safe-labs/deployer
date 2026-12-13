'use client'

import { defineInvalidations } from '@/lib/query/invalidation/invalidation'
import { orpc } from '@/lib/orpc'

import { serviceSettingsEndpoints } from './endpoints'

/**
 * The only writer is `patchSettings`. Its key is the `settings`
 * procedure's own key — the router key the previous `invalidate` set
 * used — covering every environment's read. The read-like
 * `settingsImpact` prediction invalidated nothing and has no entry.
 */
export const serviceSettingsInvalidations = defineInvalidations(
    serviceSettingsEndpoints,
    {
        patchSettings: ({ keys }) => [
            keys.settings(),
            orpc.services.settings.key(),
        ],
    }
)
