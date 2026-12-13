'use client'

import { SESSION_QUERY_KEY } from '@/lib/auth'
import { defineInvalidations } from '@/lib/query/invalidation/invalidation'
import { orpc } from '@/lib/orpc'
import { queryKeys } from '@/lib/query/query-keys'

import { settingsEndpoints } from './endpoints'

/**
 * The Better Auth query keys the settings reads hang off.
 *
 * Defined here rather than in `hooks.ts` so the read queries and the
 * auth-mutation invalidations below share one definition: renaming a
 * kind in one place cannot silently strand the other.
 */
export const settingsAuthKeys = {
    sessions: queryKeys.list('settings-auth', { kind: 'sessions' }),
    passkeys: queryKeys.list('settings-auth', { kind: 'passkeys' }),
} as const

/**
 * Keys refreshed when a Better Auth mutation succeeds.
 *
 * These mutations are not oRPC leaves, so they cannot go through
 * `settingsInvalidations` below; the hooks hand the matching factory
 * to the standalone `withInvalidationOnSuccess` helper from
 * `@/lib/invalidation` instead. The factories defer key construction
 * to success time, like the `X_KEYS` factories in the other domains.
 */
export const settingsAuthInvalidationKeys = {
    profile: () => [orpc.settings.accountGet.key(), SESSION_QUERY_KEY],
    sessions: () => [settingsAuthKeys.sessions],
    passkeys: () => [settingsAuthKeys.passkeys],
    settings: () => [orpc.settings.key()],
} as const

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
