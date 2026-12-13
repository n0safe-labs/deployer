'use client'

import { defineInvalidations } from '@/lib/invalidation'
import { orpc } from '@/lib/orpc'

import { settingsEndpoints } from './endpoints'

/**
 * Node writes refresh the node read; secret generation writes refresh the
 * secrets read (each old `refreshNode` / `refreshSecrets` set verbatim,
 * procedure key plus router key). `accountDelete`, `accountExport` and
 * `databaseTest` deliberately have NO entry: deleting the account
 * redirects to sign-in (its error path re-reads `accountGet` in the hook),
 * exporting downloads a file, and testing a database URL writes nothing.
 */
export const settingsInvalidations = defineInvalidations(settingsEndpoints, {
    managedWebToggle: ({ keys }) => [
        keys.nodeGet(),
        orpc.settings.nodeGet.key(),
    ],
    managedWebRestart: ({ keys }) => [
        keys.nodeGet(),
        orpc.settings.nodeGet.key(),
    ],
    managedWebOrigin: ({ keys }) => [
        keys.nodeGet(),
        orpc.settings.nodeGet.key(),
    ],
    managedWebTunnelEnable: ({ keys }) => [
        keys.nodeGet(),
        orpc.settings.nodeGet.key(),
    ],
    managedWebTunnelDisable: ({ keys }) => [
        keys.nodeGet(),
        orpc.settings.nodeGet.key(),
    ],
    appInstanceRevoke: ({ keys }) => [
        keys.nodeGet(),
        orpc.settings.nodeGet.key(),
    ],
    nodeConfigUpdate: ({ keys }) => [
        keys.nodeGet(),
        orpc.settings.nodeGet.key(),
    ],
    secretsRotate: ({ keys }) => [
        keys.secretsGet(),
        orpc.settings.secretsGet.key(),
    ],
    secretsRetire: ({ keys }) => [
        keys.secretsGet(),
        orpc.settings.secretsGet.key(),
    ],
})
