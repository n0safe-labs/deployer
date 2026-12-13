'use client'

import { defineInvalidations } from '@/lib/invalidation'
import { orpc } from '@/lib/orpc'

import { serviceConfigEndpoints } from './endpoints'

/**
 * Declarative invalidations for every service-config write.
 *
 * Each entry lists the affected query procedures (`keys.*`) plus the broad
 * router keys (`orpc.<module>.key()`) verbatim, so the breadth of the old
 * inline `invalidate:` arrays is preserved exactly. `runtimeDownloadBackup`
 * deliberately has NO entry: downloading a backup never invalidated
 * anything. The non-oRPC `['service-runtime', serviceId]` key the runtime
 * hooks also invalidate on success is kept in `runtime-hooks.ts`
 * (`runtimeKey`); it matches no oRPC query key.
 */
export const serviceConfigInvalidations = defineInvalidations(
    serviceConfigEndpoints,
    {
        buildSave: ({ keys }) => [
            keys.buildOverview(),
            keys.buildRuns(),
            orpc.serviceBuild.key(),
        ],
        buildCreateTrigger: ({ keys }) => [
            keys.buildOverview(),
            keys.buildRuns(),
            orpc.serviceBuild.key(),
        ],
        buildUpdateTrigger: ({ keys }) => [
            keys.buildOverview(),
            keys.buildRuns(),
            orpc.serviceBuild.key(),
        ],
        buildDeleteTrigger: ({ keys }) => [
            keys.buildOverview(),
            keys.buildRuns(),
            orpc.serviceBuild.key(),
        ],
        restoreRevision: ({ keys }) => [
            keys.historyRevisions(),
            keys.manifest(),
            keys.historyDrift(),
            orpc.services.key(),
        ],
        applyManifest: ({ keys }) => [
            keys.historyRevisions(),
            keys.manifest(),
            keys.historyDrift(),
            keys.deployHook(),
            orpc.services.key(),
        ],
        createDeployHook: ({ keys }) => [
            keys.deployHook(),
            orpc.services.key(),
        ],
        revokeDeployHook: ({ keys }) => [
            keys.deployHook(),
            orpc.services.key(),
        ],
        runtimeSave: ({ keys }) => [
            keys.runtimeOverview(),
            keys.runtimePlacement(),
            keys.runtimeVolumes(),
            orpc.serviceRuntime.key(),
            orpc.services.key(),
        ],
        runtimeCreateBackup: ({ keys }) => [
            keys.runtimeBackups(),
            keys.runtimeVolumes(),
            keys.runtimeOverview(),
            orpc.serviceRuntime.key(),
        ],
        runtimeCopyBackup: ({ keys }) => [
            keys.runtimeBackups(),
            keys.runtimeVolumes(),
            keys.runtimeOverview(),
            orpc.serviceRuntime.key(),
        ],
        runtimeRestoreBackup: ({ keys }) => [
            keys.runtimeBackups(),
            keys.runtimeVolumes(),
            keys.runtimeOverview(),
            orpc.serviceRuntime.key(),
        ],
        runtimeDeleteBackup: ({ keys }) => [
            keys.runtimeBackups(),
            keys.runtimeVolumes(),
            keys.runtimeOverview(),
            orpc.serviceRuntime.key(),
        ],
        runtimeDrillBackup: ({ keys }) => [
            keys.runtimeBackups(),
            keys.runtimeVolumes(),
            keys.runtimeOverview(),
            orpc.serviceRuntime.key(),
        ],
        runtimeScale: ({ keys }) => [
            keys.runtimeOverview(),
            keys.runtimeVolumes(),
            orpc.serviceRuntime.key(),
        ],
        runtimeRestart: ({ keys }) => [
            keys.runtimeOverview(),
            keys.runtimeVolumes(),
            keys.runtimePlacement(),
            orpc.serviceRuntime.key(),
            orpc.services.key(),
            orpc.releases.key(),
            orpc.board.key(),
        ],
        runtimeCheckImageUpdate: ({ keys }) => [
            keys.runtimeOverview(),
            keys.runtimeVolumes(),
            orpc.serviceRuntime.key(),
            orpc.services.key(),
            orpc.releases.key(),
            orpc.board.key(),
        ],
        runtimeSleepPreview: ({ keys }) => [
            keys.runtimeOverview(),
            keys.runtimeVolumes(),
            orpc.serviceRuntime.key(),
            orpc.services.key(),
            orpc.releases.key(),
            orpc.board.key(),
        ],
        runtimeWakePreview: ({ keys }) => [
            keys.runtimeOverview(),
            keys.runtimeVolumes(),
            orpc.serviceRuntime.key(),
            orpc.services.key(),
            orpc.releases.key(),
            orpc.board.key(),
        ],
    }
)
