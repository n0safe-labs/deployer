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
    rolloutVersion: orpc.template.rolloutVersion,
    listRollouts: orpc.template.listRollouts,
    create: orpc.template.create,
    update: orpc.template.update,
    delete: orpc.template.delete,
    importRegistryManifest: orpc.template.importRegistryManifest,
    listRegistryManifests: orpc.template.listRegistryManifests,
    listRegistrySources: orpc.template.listRegistrySources,
    createRegistrySource: orpc.template.createRegistrySource,
    updateRegistrySource: orpc.template.updateRegistrySource,
    deleteRegistrySource: orpc.template.deleteRegistrySource,
    listRegistryEvents: orpc.template.listRegistryEvents,
    syncRegistrySource: orpc.template.syncRegistrySource,
    publishRegistryManifest: orpc.template.publishRegistryManifest,
    verifyRegistrySignature: orpc.template.verifyRegistrySignature,
    install: orpc.template.install,
    projectsList: orpc.projects.list,
} as const

export type TemplatesEndpoints = typeof templatesEndpoints
