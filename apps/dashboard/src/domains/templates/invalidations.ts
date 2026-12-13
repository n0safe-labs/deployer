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
})
