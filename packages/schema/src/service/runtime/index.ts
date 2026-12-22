/**
 * The runtime service's own Postgres schema.
 *
 * This barrel names, by table, exactly what runtime owns: the tables whose
 * `TABLE_OWNERSHIP` entry is `runtime`, plus the ones it WRITES in `SHARED_TABLES`
 * (a writer is an owner; readers get no table here). The tables are re-exported from
 * wherever they are declared under `global/`, because the schema package is still one
 * package.
 *
 * It exists so a future per-service `drizzle-kit generate` can take ONE folder as input
 * and emit the baseline for that service's database — one folder per database. Nothing
 * consumes it yet: runtime has no baseline, and no service is split. The exports are
 * read-only: named table symbols only, so no types or schemas leak in.
 *
 * Infrastructure tables (`INFRASTRUCTURE_TABLES`) are excluded: any service may write
 * them in its own transaction, so they carry no domain ownership and would make this
 * database's boundary a lie. `local_event_outbox` is the one registry entry affected.
 */
export {
    storageBucketUsageSamples,
    storageBuckets,
} from '../../global/platform/storage-bucket'
export {
    bucketCredentials,
    bucketPolicies,
} from '../../global/runtime/bucket-policy'
export { buildArtifacts } from '../../global/runtime/build-artifact'
export { buildAttempts } from '../../global/runtime/build-attempt'
export { buildLogChunks } from '../../global/runtime/build-log-chunk'
export { cdnConfigurations, cdnPurges } from '../../global/runtime/cdn'
export { databaseBranches } from '../../global/runtime/database-branch'
export { databaseOperations } from '../../global/runtime/database-operation'
export { deploymentJobs } from '../../global/runtime/deployment-job'
export { deploymentManifests } from '../../global/runtime/deployment-manifest'
export {
    deploymentDeadLetterJobs,
    deploymentQueueJobs,
    deploymentRetryPolicies,
} from '../../global/runtime/deployment-queue'
export {
    deploymentRunResources,
    deploymentRuns,
} from '../../global/runtime/deployment-run'
export { deploymentScheduleStates } from '../../global/runtime/deployment-schedule-state'
export { deploymentTriggerEvents } from '../../global/runtime/deployment-trigger-event'
export {
    deploymentApprovalVotes,
    deploymentApprovals,
    deploymentLogs,
    deploymentRollbacks,
    deploymentRules,
    deploymentStreams,
    deployments,
    environmentPromotions,
} from '../../global/runtime/deployment'
export { dockerRuntimeActivities } from '../../global/runtime/docker-runtime-activity'
export {
    dockerImageSboms,
    dockerImageSecurityLifecycle,
    dockerImageSecurityScanHistory,
    dockerImageSecurityScans,
} from '../../global/runtime/docker-security-scan'
export {
    edgeFunctionDeployments,
    edgeFunctionVersions,
    edgeFunctions,
} from '../../global/runtime/edge-function'
export { workloadEgressEnforcements } from '../../global/runtime/egress-enforcement'
export { deploymentCache } from '../../global/runtime/github-provider'
export { imageProjectMembership } from '../../global/runtime/image-project-membership'
export { kubernetesClusters } from '../../global/runtime/kubernetes-cluster'
export { logDrainDeliveries, logDrains } from '../../global/runtime/log-drain'
export { requestCaptures, runtimeLogs } from '../../global/runtime/logs'
export {
    databaseBackupExecutions,
    databaseBackupScheduleEvents,
    databaseBackupSchedules,
    databaseBaseBackups,
    databasePitrConfig,
    databaseReplicaMembers,
    databaseReplicaSetEvents,
    databaseReplicaSets,
    databaseRestorePoints,
    databaseWalSegments,
    managedDatabases,
} from '../../global/runtime/managed-database'
export { meteringRollups, meteringSamples } from '../../global/runtime/metering'
export { projectRegistryCredentials } from '../../global/runtime/project-registry-credential'
export { requestEvents } from '../../global/runtime/request-events'
export {
    runbookActionRuns,
    runbookActions,
    runbookApprovals,
    runbookEvents,
    runbookRuns,
    runbooks,
} from '../../global/runtime/runbook'
export {
    localBuildCache,
    localQueueJobs,
    localRuntimeProcesses,
} from '../../global/runtime/runtime'
export {
    scheduleRunAttempts,
    scheduleRunLogs,
} from '../../global/runtime/schedule-run'
export {
    serviceScheduleRuns,
    serviceSchedules,
} from '../../global/runtime/schedule'
export {
    secretLeases,
    secretRotationPolicies,
    secretRotationRuns,
    secretRotationState,
} from '../../global/runtime/secret-rotation'
export {
    webhookDeliveries,
    webhookDeliveryAttempts,
    webhookSubscriptions,
} from '../../global/runtime/webhook'

export {
    devSessionEvents,
    devSessions,
    serviceEnvironmentCapabilities,
} from '../../global/runtime/dev-session'
export { workloadCredentials } from '../../global/runtime/workload-token'
export { containerMetricSamples } from '../../global/runtime/container-metrics'
export {
    terminalSessionEvents,
    terminalSessions,
} from '../../global/runtime/terminal-history'
export {
    platformSecretAuditEvents,
    platformSecretVersions,
    platformSecrets,
} from '../../global/runtime/platform-secret'
export {
    serviceVolumeBackupRuns,
    serviceVolumeBackupSchedules,
} from '../../global/runtime/volume-backup'
export { databaseBackupDestinationStates } from '../../global/runtime/managed-database'
export { runtimeUsageSamples } from '../../global/runtime/metering'
export {
    serviceMetricRollups,
    serviceMetricSamples,
} from '../../global/runtime/metric-sample'
export { runtimeAppAuditEvents } from '../../global/runtime/runtime-app-audit'
export { runtimeAppStorageCredentialLeases } from '../../global/runtime/runtime-app-storage-lease'
export {
    runtimeAppSecretGrants,
    runtimeAppSecretLeases,
} from '../../global/runtime/runtime-app-secrets'
export { runtimeAppEvents } from '../../global/runtime/runtime-app-events'
export {
    runtimeAppTasks,
    runtimeJobAttempts,
    runtimeJobs,
} from '../../global/runtime/runtime-app-jobs'
export { runtimePortLeases } from '../../global/runtime/runtime-app-port-leases'
export {
    runtimeAppProcessPolicies,
    runtimeAppProcesses,
} from '../../global/runtime/runtime-app-processes'
export {
    runtimeAppScheduleRuns,
    runtimeAppSchedules,
} from '../../global/runtime/runtime-app-schedules'
export {
    workloadCredentialEvents,
    workloadCredentialNodeSyncs,
} from '../../global/runtime/workload-credential-lifecycle'
export {
    runtimeAppPeerAudiences,
    runtimeAppPeerGrants,
    runtimeAppPeerKeys,
    runtimeAppPeerRevocations,
} from '../../global/runtime/runtime-app-peer'
export {
    runtimeAuditCheckpoints,
    runtimeAuditExports,
    runtimeAuditRetentionPolicies,
    runtimeQuotaPolicies,
} from '../../global/runtime/runtime-governance'
export { deploymentRuntimeBindings } from '../../global/runtime/deployment-runtime-binding'
export {
    composeStackOperations,
    composeStacks,
} from '../../global/runtime/compose-stack'
export {
    otlpTraceIngestAudits,
    otlpTraceSpans,
} from '../../global/runtime/otlp-trace'
export {
    storageBucketMeasureRuns,
    storageBucketMeasureState,
} from '../../global/platform/storage-bucket-measure'
export {
    scheduleExecutorOperations,
    scheduleExternalResources,
} from '../../global/runtime/schedule-executor'
export { runtimeAppProcessHardeningPolicies } from '../../global/runtime/runtime-app-process-hardening'
export {
    deploymentRuntimeOperations,
    deploymentRuntimeResources,
    runtimeDoorProvisionings,
} from '../../global/runtime/deployment-runtime-provisioning'
export {
    runtimeAppGcRuns,
    runtimeAppGcState,
} from '../../global/runtime/runtime-app-gc'
export {
    runtimeAppHealthProbeRuns,
    runtimeAppHealthProbeState,
} from '../../global/runtime/runtime-app-health-probe'
export {
    runtimeAppVolumeBackups,
    runtimeAppVolumeBackupRuns,
} from '../../global/runtime/runtime-app-volume-backups'
export {
    runtimeAppOwnedSecrets,
    runtimeAppOwnedSecretBindings,
} from '../../global/runtime/runtime-app-secret-write'
export {
    runtimeAppPlatformSecretBindings,
    runtimeAppStepUpProofs,
} from '../../global/runtime/runtime-app-platform-secret-bindings'
export { runtimeAppDatabaseCredentialLeases } from '../../global/runtime/runtime-app-database-credential-leases'
export { runtimeAppVolumeSnapshotOperations } from '../../global/runtime/runtime-app-native-volume-snapshots'
export {
    managedDatabaseRuntimeResources,
    managedDatabaseRuntimeOperations,
} from '../../global/runtime/managed-database-non-docker'
export { runtimeAppHostnames } from '../../global/runtime/runtime-app-h04-edge'
export {
    runtimeAppWebhookDeliveries,
    runtimeAppWebhookEndpoints,
    runtimeAppWebhookInboundDeliveries,
    runtimeAppWebhookSubscriptions,
} from '../../global/runtime/runtime-app-h04-webhooks'
export { runtimeAppCdnPurgeRequests } from '../../global/runtime/runtime-app-h04-cdn'
export {
    runtimeAppPortPublications,
    runtimeAppSidecars,
} from '../../global/runtime/runtime-app-h04-sidecars'
export {
    runtimeAppMetricEmitRequests,
    runtimeAppScrapeConfigs,
} from '../../global/runtime/runtime-app-h05-metrics'
export {
    runtimeCollectorRuns,
    runtimeCollectorState,
    runtimeMetricHistoryRuns,
    runtimeMetricHistoryState,
} from '../../global/runtime/runtime-app-h05-collectors'
export {
    runtimeAccessLogSourceRuns,
    runtimeAccessLogSourceState,
    runtimeAppLogDrainRuns,
    runtimeAppLogDrainState,
} from '../../global/runtime/runtime-app-h05-access-log'
export {
    runtimeAppWatchCursors,
    runtimeAppWatchEvents,
    runtimeAppWatchHeads,
} from '../../global/runtime/runtime-app-h05-watch'
export {
    sloRollbackActions,
    sloRollbackPolicies,
} from '../../global/runtime/slo-rollback'
export {
    releaseGateRuns,
    trafficShadowPolicies,
    trafficShadowStates,
} from '../../global/runtime/release-gate'
export {
    platformBaseBackups,
    platformPitrConfig,
    platformPitrEvents,
    platformRestorePoints,
    platformWalSegments,
} from '../../global/runtime/platform-pitr'
export {
    buildWorkers,
    buildSandboxJobs,
    buildAttestations,
} from '../../global/runtime/build-sandbox'
