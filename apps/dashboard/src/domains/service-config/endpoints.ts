'use client'

import { orpc } from '@/lib/orpc'

/**
 * Every service-config procedure, flat by operation (aggregate domain: the
 * Build, History, Health, Observability and Runtime tabs share one trio).
 *
 * Prefixes only where the bare operation name would collide across modules:
 * `build*` is `serviceBuild.*`, `runtime*` is `serviceRuntime.*` (both speak
 * `overview`). `logsStream`/`metricsStream` are the live SSE tails the
 * observability hooks subscribe to through `.call(input, { signal })`.
 */
export const serviceConfigEndpoints = {
    buildOverview: orpc.serviceBuild.overview,
    buildRuns: orpc.serviceBuild.runs,
    buildSave: orpc.serviceBuild.save,
    buildCreateTrigger: orpc.serviceBuild.createTrigger,
    buildUpdateTrigger: orpc.serviceBuild.updateTrigger,
    buildDeleteTrigger: orpc.serviceBuild.deleteTrigger,
    historyRevisions: orpc.services.historyRevisions,
    revisionDiff: orpc.services.revisionDiff,
    restoreRevision: orpc.services.restoreRevision,
    restoreRevisionPreview: orpc.services.restoreRevisionPreview,
    manifest: orpc.services.manifest,
    applyManifest: orpc.services.applyManifest,
    historyDrift: orpc.services.historyDrift,
    deployHook: orpc.services.deployHook,
    createDeployHook: orpc.services.createDeployHook,
    revokeDeployHook: orpc.services.revokeDeployHook,
    health: orpc.serviceHealth.health,
    components: orpc.serviceHealth.components,
    logs: orpc.serviceObservability.logs,
    logsHistory: orpc.serviceObservability.logsHistory,
    logsStream: orpc.serviceObservability.logsStream,
    metrics: orpc.serviceObservability.metrics,
    metricsStream: orpc.serviceObservability.metricsStream,
    runtimeOverview: orpc.serviceRuntime.overview,
    runtimePlacement: orpc.serviceRuntime.placement,
    runtimeSave: orpc.serviceRuntime.save,
    runtimeVolumes: orpc.serviceRuntime.volumes,
    runtimeBackups: orpc.serviceRuntime.backups,
    runtimeCreateBackup: orpc.serviceRuntime.createBackup,
    runtimeCopyBackup: orpc.serviceRuntime.copyBackup,
    runtimeRestoreBackup: orpc.serviceRuntime.restoreBackup,
    runtimeDeleteBackup: orpc.serviceRuntime.deleteBackup,
    runtimeDrillBackup: orpc.serviceRuntime.drillBackup,
    runtimeDownloadBackup: orpc.serviceRuntime.downloadBackup,
    runtimeScale: orpc.serviceRuntime.scale,
    runtimeRestart: orpc.serviceRuntime.restart,
    runtimeCheckImageUpdate: orpc.serviceRuntime.checkImageUpdate,
    runtimeImageUpdate: orpc.serviceRuntime.imageUpdate,
    runtimeSleepPreview: orpc.serviceRuntime.sleepPreview,
    runtimeWakePreview: orpc.serviceRuntime.wakePreview,
} as const

export type ServiceConfigEndpoints = typeof serviceConfigEndpoints
