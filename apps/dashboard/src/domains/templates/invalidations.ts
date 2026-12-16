'use client'

import { defineInvalidations } from '@/lib/query/invalidation/invalidation'
import { orpc } from '@/lib/orpc'

import { templatesEndpoints } from './endpoints'

/**
 * Applying a version migration refreshes the catalogue/detail reads (the
 * `template` scope verbatim). Installing creates a service in a project,
 * so it keeps its old cross-domain set: `template`, `projects`, `services`
 * and the `groups` tree scope. `previewVersionMigration` is a read and
 * deliberately has NO entry.
 */
export const templatesInvalidations = defineInvalidations(templatesEndpoints, {
    applyVersionMigration: ({ keys }) => [
        keys.catalogue(),
        keys.detail(),
        orpc.template.key(),
    ],
    install: ({ keys }) => [
        keys.catalogue(),
        keys.detail(),
        keys.projectsList(),
        orpc.template.key(),
        orpc.projects.key(),
        orpc.services.key(),
        orpc.groups.key(),
    ],
    // A verification run rewrites the verified state the gallery cards and
    // the detail panel render, so refresh the catalogue scopes and detail.
    runVerification: ({ keys }) => [
        keys.catalogue(),
        keys.browseCatalogue(),
        keys.detail(),
        orpc.template.key(),
    ],
    rolloutVersion: ({ keys }) => [
        keys.catalogue(),
        keys.detail(),
        keys.listRollouts(),
        orpc.template.key(),
        orpc.services.key(),
    ],
    create: ({ keys }) => [
        keys.catalogue(),
        keys.detail(),
        orpc.template.key(),
    ],
    update: ({ keys }) => [
        keys.catalogue(),
        keys.detail(),
        orpc.template.key(),
    ],
    delete: ({ keys }) => [keys.catalogue(), orpc.template.key()],
    importRegistryManifest: ({ keys }) => [
        keys.catalogue(),
        keys.detail(),
        keys.listRegistryManifests(),
        keys.listRegistrySources(),
        keys.listRegistryEvents(),
        orpc.template.key(),
    ],
    createRegistrySource: ({ keys }) => [
        keys.listRegistrySources(),
        keys.listRegistryEvents(),
        orpc.template.key(),
    ],
    updateRegistrySource: ({ keys }) => [
        keys.listRegistrySources(),
        keys.listRegistryEvents(),
        orpc.template.key(),
    ],
    deleteRegistrySource: ({ keys }) => [
        keys.listRegistrySources(),
        keys.listRegistryEvents(),
        orpc.template.key(),
    ],
    syncRegistrySource: ({ keys }) => [
        keys.catalogue(),
        keys.detail(),
        keys.listRegistrySources(),
        keys.listRegistryEvents(),
        keys.browseCatalogue(),
        orpc.template.key(),
    ],
    publishRegistryManifest: ({ keys }) => [
        keys.listRegistrySources(),
        keys.listRegistryEvents(),
        orpc.template.key(),
    ],
    verifyRegistrySignature: ({ keys }) => [
        keys.listRegistryEvents(),
        orpc.template.key(),
    ],
})
