'use client'

import { orpc } from '@/lib/orpc'

/**
 * The settings BFF procedures (`settings.*`), flat by operation.
 *
 * The Better Auth calls in `hooks.ts` (passkeys, password, two-factor,
 * sessions, profile rename) are NOT oRPC procedures and have no alias
 * here: the passkey, password, session and profile-rename mutations
 * invalidate through `settingsAuthInvalidationKeys` in
 * `invalidations.ts`, via the standalone `withInvalidationOnSuccess`.
 */
export const settingsEndpoints = {
    recoveryStatus: orpc.auth.recoveryStatus,
    accountGet: orpc.settings.accountGet,
    stepUpGet: orpc.settings.stepUpGet,
    accountExport: orpc.settings.accountExport,
    accountDelete: orpc.settings.accountDelete,
    nodeGet: orpc.settings.nodeGet,
    managedWebToggle: orpc.settings.managedWebToggle,
    managedWebRestart: orpc.settings.managedWebRestart,
    managedWebOrigin: orpc.settings.managedWebOrigin,
    managedWebTunnelEnable: orpc.settings.managedWebTunnelEnable,
    managedWebTunnelDisable: orpc.settings.managedWebTunnelDisable,
    appInstanceRevoke: orpc.settings.appInstanceRevoke,
    nodeConfigUpdate: orpc.settings.nodeConfigUpdate,
    databaseTest: orpc.settings.databaseTest,
    secretsGet: orpc.settings.secretsGet,
    secretsStored: orpc.settings.secretsStored,
    secretsRotate: orpc.settings.secretsRotate,
    secretsRetire: orpc.settings.secretsRetire,
} as const

export type SettingsEndpoints = typeof settingsEndpoints
