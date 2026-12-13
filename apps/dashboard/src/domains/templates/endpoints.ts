'use client'

import { orpc } from '@/lib/orpc'

/**
 * The templates domain's `template.*` procedures, flat by operation.
 *
 * `projectsList` is the install sheet's existing-project picker source
 * (a cross-domain read aliased here so this domain's hooks need no direct
 * `orpc.*` access); installs never invalidate it directly — they refresh
 * the whole `projects` scope instead (see `invalidations.ts`).
 */
export const templatesEndpoints = {
    catalogue: orpc.template.catalogue,
    browseCatalogue: orpc.template.browseCatalogue,
    validateParameters: orpc.template.validateParameters,
    runVerification: orpc.template.runVerification,
    detail: orpc.template.detail,
    previewVersionMigration: orpc.template.previewVersionMigration,
    applyVersionMigration: orpc.template.applyVersionMigration,
    install: orpc.template.install,
    projectsList: orpc.projects.list,
} as const

export type TemplatesEndpoints = typeof templatesEndpoints
