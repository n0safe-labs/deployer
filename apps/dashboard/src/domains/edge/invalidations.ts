'use client'

import { defineInvalidations } from '@/lib/invalidation'

import { edgeEndpoints } from './endpoints'

/**
 * A definition write only ever moved the list. A deploy or rollback
 * attempt moves the list, the deployment ledger and the version
 * snapshots (the versions key was invalidated manually in `onSuccess`
 * on top of the declarative list + deployments pair).
 */
export const edgeInvalidations = defineInvalidations(edgeEndpoints, {
    create: ({ keys }) => [keys.list()],
    update: ({ keys }) => [keys.list()],
    delete: ({ keys }) => [keys.list()],
    deploy: ({ keys }) => [keys.list(), keys.deployments(), keys.versions()],
    rollback: ({ keys }) => [
        keys.list(),
        keys.deployments(),
        keys.versions(),
    ],
})
