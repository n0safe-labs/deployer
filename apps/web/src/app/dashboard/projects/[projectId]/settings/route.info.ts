import { z } from 'zod'

import { SETTINGS_SECTION_IDS } from './_utils/sections'

// Auto-generated flags - DO NOT EDIT manually, these are synced by dr:build
export const page = true;
export const layout = false;
export const Route = {
    name: 'AuthDashboardProjectsProjectIdSettings',
    params: z.object({
        projectId: z.string(),
    }),
    search: z.object({
        /**
         * An unknown `?section=` falls back to `general`, never a 404: the value
         * is a place in one page, not a resource that can be missing.
         */
        section: z.enum(SETTINGS_SECTION_IDS).catch('general'),
    }),
}
