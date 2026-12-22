import { statSync } from 'node:fs'

import { createORPCClient } from '@orpc/client'
import { OpenAPILink } from '@orpc/openapi/fetch'

import {
    combineSignals,
    timeoutSignal,
} from '@deployer/orpc-utils/client/fetch-with-timeout'
import { redactSecret } from '@deployer/orpc-utils/client/redact'

import { runtimeAppContract } from './contract'
import {
    PlatformAbsentError,
    PlatformProtocolError,
    RuntimeAbortError,
    RuntimeProtocolError,
    RuntimeStreamError,
    RuntimeTimeoutError,
    isRuntimeError,
    normalizeHttpResponseError,
    normalizeRuntimeError,
} from './errors'
import { isRetryableError } from './helpers/retry'
import {
    RUNTIME_PROTOCOL_VERSION,
    readTokenFile,
    resolveCallOptions,
    resolveRuntimeOptions,
} from './options'
import {
    RUNTIME_IF_MODIFIED_SINCE_HEADER,
    RUNTIME_IF_NONE_MATCH_HEADER,
} from './public-types'
import { SseParser } from './transport/sse'
import { unixSocketFetch } from './transport/unix-fetch'

import type { RuntimeError } from './errors'
import type { FetchLike } from './fetch'
import type {
    ResolvedRuntimeOptions,
    RuntimeCallOptions,
    RuntimeClientOptions,
    RuntimeStreamOptions,
} from './options'
import type { RuntimeContractClient } from './public-types'
import type {
    AccessLogQuery,
    AccessLogResponse,
    PeerAssertionMintInput,
    PeerAssertionMintOutput,
    PeerAssertionVerifyInput,
    PeerAssertionVerifyOutput,
    RuntimeConfigSnapshot,
    RuntimeConfigWatchEvent,
    RuntimeDeployment,
    RuntimeEventPublish,
    RuntimeEventPublishInput,
    RuntimeFlagEvaluateInput,
    RuntimeFlagEvaluation,
    RuntimeFlagSnapshot,
    RuntimeFlagValue,
    RuntimeFlagWatchEvent,
    RuntimeJob,
    RuntimeJobAwaitInput,
    RuntimeJobEnqueueInput,
    RuntimeJobsList,
    RuntimeLifecycleEvent,
    RuntimeLogLine,
    RuntimeProcess,
    RuntimeProcessCreateInput,
    RuntimeProcessExec,
    RuntimeProcessExecInput,
    RuntimeProcessList,
    RuntimeProcessLogLine,
    RuntimeProcessPolicy,
    RuntimeProcessPolicyUpdateInput,
    RuntimeProcessSignal,
    RuntimeProcessSignalName,
    RuntimeProcessTask,
    RuntimeProcessTaskInput,
    RuntimeSchedule,
    RuntimeScheduleActionInput,
    RuntimeScheduleCreateInput,
    RuntimeScheduleList,
    RuntimeScheduleRun,
    RuntimeScheduleRunsList,
    RuntimeScheduleUpdateInput,
    RuntimeGatewayTokenExchangeInput,
    RuntimeGatewayTokenExchange,
    RuntimeGatewaySession,
    RuntimeGatewayRevokeInput,
    RuntimeGatewayRevoke,
    RuntimeAppUrls,
    RuntimeAppHostnameAddInput,
    RuntimeAppHostnameAdd,
    RuntimeAppHostnameVerify,
    RuntimeAppHostnameRemove,
    RuntimeAppPortPublication,
    RuntimeAppPortsList,
    RuntimeAppPortAllocateInput,
    RuntimeAppPortExposeInput,
    RuntimeWebhookEndpointCreateInput,
    RuntimeWebhookEndpointCreate,
    RuntimeWebhookEndpointRotateSecretInput,
    RuntimeWebhookEndpointRotateSecret,
    RuntimeWebhookEndpointDelete,
    RuntimeWebhookEndpointsList,
    RuntimeWebhookInboundDeliveriesQuery,
    RuntimeWebhookInboundDeliveries,
    RuntimeWebhookSubscriptionCreateInput,
    RuntimeWebhookSubscriptionCreate,
    RuntimeWebhookSubscriptionDelete,
    RuntimeWebhookSubscriptionsList,
    RuntimeWebhookOutboundDeliveriesQuery,
    RuntimeWebhookOutboundDeliveries,
    RuntimeCdnPurgeRequest,
    RuntimeCdnPurgeCreateInput,
    RuntimeCdnPurgeCreate,
    RuntimeCdnPurgeListQuery,
    RuntimeCdnPurgeList,
    RuntimeSidecar,
    RuntimeSidecarCreateInput,
    RuntimeSidecarsList,
    RuntimeSidecarLogsQuery,
    RuntimeSidecarLogs,
    RuntimeSidecarRemove,
    RuntimeConfigHistoryQuery,
    RuntimeConfigHistoryPage,
    RuntimeConfigWatchPollQuery,
    RuntimeConfigWatchPollResponse,
    RuntimeFlagHistoryQuery,
    RuntimeFlagHistoryPage,
    RuntimeFlagWatchPollQuery,
    RuntimeFlagWatchPollResponse,
    RuntimeFlagEvaluateBatchInput,
    RuntimeFlagEvaluateBatchOutput,
    RuntimeLogTailQuery,
    RuntimeLogTailEvent,
    RuntimeMetricEmitInput,
    RuntimeMetricEmitResult,
    RuntimeMetricStreamQuery,
    RuntimeMetricStreamEvent,
    RuntimeMetricScrapeConfig,
    RuntimeMetricScrapeConfigSetInput,
    RuntimeMetricScrapeConfigDeleteResult,
    RuntimeMetricCollectors,
    RuntimeMetricCollectorRunInput,
    RuntimeMetricCollectorRunResult,
    AccessLogSourcesResponse,
} from './public-types'
import type { SseMessage } from './transport/sse'

export type { RuntimeCallOptions, RuntimeStreamOptions } from './options'
export type { RuntimeClientOptions } from './options'
export type {
    AccessLogEvent,
    AccessLogQuery,
    AccessLogResponse,
    AccessLogStatusClass,
    AccessLogWindow,
    PeerAssertionMintInput,
    PeerAssertionMintOutput,
    PeerAssertionScope,
    PeerAssertionVerifyInput,
    PeerAssertionVerifyOutput,
    RuntimeConfigSnapshot,
    RuntimeConfigWatchEvent,
    RuntimeConfigWatchQuery,
    RuntimeDeployment,
    RuntimeDiscoveryWaitQuery,
    RuntimeEventCategory,
    RuntimeEventPublish,
    RuntimeEventPublishInput,
    RuntimeEffectivePolicySummary,
    RuntimeFeature,
    RuntimeFlagEvaluateInput,
    RuntimeFlagEvaluation,
    RuntimeFlagSnapshot,
    RuntimeFlagSnapshotEntry,
    RuntimeFlagValue,
    RuntimeFlagWatchEvent,
    RuntimeFlagKind,
    RuntimeFlagScopeKind,
    RuntimeHealthComponent,
    RuntimeHealthDependency,
    RuntimeJob,
    RuntimeJobAwaitInput,
    RuntimeJobEnqueueInput,
    RuntimeJobStatus,
    RuntimeJobsList,
    RuntimeLifecycleEvent,
    RuntimeLogEmitLine,
    RuntimeLogHistoryCursor,
    RuntimeLogLevel,
    RuntimeLogLine,
    RuntimeLogStream,
    RuntimeLogsPage,
    RuntimeLogsQuery,
    RuntimeMetricCatalogEntry,
    RuntimeProcess,
    RuntimeProcessCreateInput,
    RuntimeProcessExec,
    RuntimeProcessExecInput,
    RuntimeProcessHealth,
    RuntimeProcessHealthSource,
    RuntimeProcessHealthStatus,
    RuntimeProcessList,
    RuntimeProcessLogLine,
    RuntimeProcessPolicy,
    RuntimeProcessPolicyUpdateInput,
    RuntimeProcessSignal,
    RuntimeProcessSignalName,
    RuntimeProcessTask,
    RuntimeProcessTaskInput,
    RuntimeQuotaPolicySource,
    RuntimeQuotaScopeKind,
    RuntimeQuotaSummary,
    RuntimeSchedule,
    RuntimeScheduleActionInput,
    RuntimeScheduleCreateInput,
    RuntimeScheduleList,
    RuntimeScheduleRun,
    RuntimeScheduleRunsList,
    RuntimeScheduleUpdateInput,
    RuntimeService,
    RuntimeScope,
    RuntimeGatewayPrincipalKind,
    RuntimeGatewayTokenExchangeInput,
    RuntimeGatewayTokenExchange,
    RuntimeGatewaySession,
    RuntimeGatewayRevokeInput,
    RuntimeGatewayRevoke,
    RuntimeAppUrlTls,
    RuntimeAppUrl,
    RuntimeAppUrlSource,
    RuntimeAppUrls,
    RuntimeAppHostnameRequestStatus,
    RuntimeAppHostnameRefusal,
    RuntimeAppHostnameRequest,
    RuntimeAppHostnameAddInput,
    RuntimeAppHostnameAdd,
    RuntimeAppHostnameVerify,
    RuntimeAppHostnameRemove,
    RuntimeAppPortPublicationStatus,
    RuntimeAppPortPublication,
    RuntimeAppPortsList,
    RuntimeAppPortAllocateInput,
    RuntimeAppPortExposeInput,
    RuntimeWebhookRefusal,
    RuntimeWebhookEndpoint,
    RuntimeWebhookEndpointCreateInput,
    RuntimeWebhookEndpointCreate,
    RuntimeWebhookEndpointRotateSecretInput,
    RuntimeWebhookEndpointRotateSecret,
    RuntimeWebhookEndpointDelete,
    RuntimeWebhookEndpointsList,
    RuntimeWebhookInboundDeliveryStatus,
    RuntimeWebhookInboundDelivery,
    RuntimeWebhookInboundDeliveriesQuery,
    RuntimeWebhookInboundDeliveries,
    RuntimeWebhookSubscription,
    RuntimeWebhookSubscriptionCreateInput,
    RuntimeWebhookSubscriptionCreate,
    RuntimeWebhookSubscriptionDelete,
    RuntimeWebhookSubscriptionsList,
    RuntimeWebhookOutboundDeliveryStatus,
    RuntimeWebhookOutboundDelivery,
    RuntimeWebhookOutboundDeliveriesQuery,
    RuntimeWebhookOutboundDeliveries,
    RuntimeCdnPurgeKind,
    RuntimeCdnPurgeStatus,
    RuntimeCdnPurgeTargets,
    RuntimeCdnPurgeHostResult,
    RuntimeCdnPurgeRefusal,
    RuntimeCdnPurgeRequest,
    RuntimeCdnPurgeCreateInput,
    RuntimeCdnPurgePlan,
    RuntimeCdnPurgeCreate,
    RuntimeCdnPurgeListQuery,
    RuntimeCdnPurgeList,
    RuntimeSidecarStatus,
    RuntimeSidecarRestartPolicy,
    RuntimeSidecarEnvRef,
    RuntimeSidecarPort,
    RuntimeSidecarVolume,
    RuntimeSidecarResources,
    RuntimeSidecarHardening,
    RuntimeSidecarReadiness,
    RuntimeSidecarSpec,
    RuntimeSidecarHealth,
    RuntimeSidecar,
    RuntimeSidecarCreateInput,
    RuntimeSidecarQuota,
    RuntimeSidecarsList,
    RuntimeSidecarLogsQuery,
    RuntimeSidecarLogLine,
    RuntimeSidecarLogs,
    RuntimeSidecarRemove,
    RuntimeConfigWatchHistoryEvent,
    RuntimeConfigHistoryQuery,
    RuntimeConfigHistoryPage,
    RuntimeConfigWatchPollQuery,
    RuntimeConfigWatchPollResponse,
    RuntimeFlagWatchHistoryEvent,
    RuntimeFlagHistoryQuery,
    RuntimeFlagHistoryPage,
    RuntimeFlagWatchPollQuery,
    RuntimeFlagWatchPollResponse,
    RuntimeFlagEvaluateBatchItem,
    RuntimeFlagEvaluateBatchInput,
    RuntimeFlagBatchItemErrorCode,
    RuntimeFlagBatchItemErrorReason,
    RuntimeFlagBatchItemError,
    RuntimeFlagEvaluateBatchResult,
    RuntimeFlagEvaluateBatchOutput,
    RuntimeLogTailMode,
    RuntimeLogTailLevel,
    RuntimeLogTailSource,
    RuntimeLogTailErrorCode,
    RuntimeLogTailEndReason,
    RuntimeLogTailQuery,
    RuntimeLogTailLine,
    RuntimeLogTailErrorEvent,
    RuntimeLogTailEndEvent,
    RuntimeLogTailEvent,
    RuntimeMetricKind,
    RuntimeMetricLabels,
    RuntimeMetricEmitPoint,
    RuntimeMetricEmitInput,
    RuntimeMetricEmitResult,
    RuntimeMetricStreamMode,
    RuntimeMetricStreamQuery,
    RuntimeMetricStreamSample,
    RuntimeMetricStreamHistogram,
    RuntimeMetricStreamErrorCode,
    RuntimeMetricStreamEvent,
    RuntimeMetricScrapeScheme,
    RuntimeMetricScrapeProviderStatus,
    RuntimeMetricScrapeProvider,
    RuntimeMetricScrapeConfig,
    RuntimeMetricScrapeConfigSetInput,
    RuntimeMetricScrapeConfigDeleteResult,
    RuntimeMetricCollectorId,
    RuntimeMetricCollectorProvider,
    RuntimeMetricCollectorKind,
    RuntimeMetricCollectorAvailability,
    RuntimeMetricCollectorRunStatus,
    RuntimeMetricCollectorCounts,
    RuntimeMetricCollectorLastRun,
    RuntimeMetricCollectorRun,
    RuntimeMetricCollectorState,
    RuntimeMetricCollector,
    RuntimeMetricCollectors,
    RuntimeMetricCollectorParams,
    RuntimeMetricCollectorRunInput,
    RuntimeMetricCollectorRunResult,
    AccessLogSource,
    AccessLogSourceFilter,
    AccessLogSourceStatus,
    AccessLogSourceInfo,
    AccessLogSourcesResponse,
} from './public-types'
// `index.ts` publishes the raw contract client under this name.
export type { RuntimeContractClient } from './public-types'

export type RuntimeWhoami = Awaited<
    ReturnType<RuntimeContractClient['meta']['whoami']>
>
export type RuntimeInfo = Awaited<
    ReturnType<RuntimeContractClient['meta']['info']>
>
export type RuntimeMetaDeployment = Awaited<
    ReturnType<RuntimeContractClient['meta']['deployment']>
>

export type RuntimeDiscoveryWaitInput = Parameters<
    RuntimeContractClient['discovery']['wait']
>[0]
export type RuntimeDiscoveryWaitOutput = Awaited<
    ReturnType<RuntimeContractClient['discovery']['wait']>
>
export type RuntimeDiscoveryWaitForOptions = {
    readonly timeoutMs?: number | undefined
    readonly pollIntervalMs?: number | undefined
} & Omit<RuntimeCallOptions, 'timeoutMs'>

export type RuntimeDiscoveryResolveInput = Parameters<
    RuntimeContractClient['discovery']['resolve']
>[0]
export type RuntimeDiscoveryResolveOutput = Awaited<
    ReturnType<RuntimeContractClient['discovery']['resolve']>
>
export type RuntimeDiscoveryListInput = Parameters<
    RuntimeContractClient['discovery']['list']
>[0]
export type RuntimeDiscoveryListOutput = Awaited<
    ReturnType<RuntimeContractClient['discovery']['list']>
>
export type RuntimeLogsQueryInput = Parameters<
    RuntimeContractClient['logs']['query']
>[0]
export type RuntimeLogsQueryOutput = Awaited<
    ReturnType<RuntimeContractClient['logs']['query']>
>

type FirstArg<F> = F extends (...args: infer A) => unknown ? A[0] : never
type QueryOf<T> =
    Exclude<T, undefined> extends {
        readonly query?: infer Q
    }
        ? NonNullable<Q>
        : never

export type RuntimeLogEmitInput = FirstArg<
    RuntimeContractClient['logs']['emit']
>
export type RuntimeLogEmitResult = Awaited<
    ReturnType<RuntimeContractClient['logs']['emit']>
>
export type RuntimeLogHistoryQuery = QueryOf<
    FirstArg<RuntimeContractClient['logs']['history']>
>
export type RuntimeLogHistoryPage = Awaited<
    ReturnType<RuntimeContractClient['logs']['history']>
>
export type RuntimeLogHistoryLine = RuntimeLogHistoryPage['lines'][number]
export type RuntimeLogHistoryStreamQuery = QueryOf<
    FirstArg<RuntimeContractClient['logs']['historyStream']>
>

export type RuntimeMetricsCatalog = Awaited<
    ReturnType<RuntimeContractClient['metrics']['catalog']>
>
export type RuntimeMetricsSeries = Awaited<
    ReturnType<RuntimeContractClient['metrics']['series']>
>
export type RuntimeMetricsSeriesQuery = QueryOf<
    FirstArg<RuntimeContractClient['metrics']['series']>
>
export type RuntimeMetricsSeriesInput = Omit<
    RuntimeMetricsSeriesQuery,
    'labels'
> & {
    readonly labels?: Record<string, string> | string | undefined
}
export type RuntimeMetricsScrape = Awaited<
    ReturnType<RuntimeContractClient['metrics']['scrape']>
>

export type RuntimeUsage = Awaited<
    ReturnType<RuntimeContractClient['usage']['get']>
>
export type RuntimeUsageRead = Omit<RuntimeUsage, 'quota'>
export type RuntimeUsageQuota = RuntimeUsage['quota']
export type RuntimeUsageQuery = QueryOf<
    FirstArg<RuntimeContractClient['usage']['get']>
>

export type RuntimeHealthHistoryPage = Awaited<
    ReturnType<RuntimeContractClient['health']['get']>
>
export type RuntimeHealthHistoryQuery = QueryOf<
    FirstArg<RuntimeContractClient['health']['get']>
>
export type RuntimeHealthReport = Awaited<
    ReturnType<RuntimeContractClient['health']['report']>
>
export type RuntimeHealthReportInput = FirstArg<
    RuntimeContractClient['health']['report']
>

export type RuntimeStorageVolumesInput = QueryOf<
    FirstArg<RuntimeContractClient['storage']['volumes']>
>
export type RuntimeStorageVolumes = Awaited<
    ReturnType<RuntimeContractClient['storage']['volumes']>
>
export type RuntimeStoragePresignInput = FirstArg<
    RuntimeContractClient['storage']['presignGet']
>
export type RuntimeStoragePresign = Awaited<
    ReturnType<RuntimeContractClient['storage']['presignGet']>
>
export type RuntimeStorageCredentialRedeemInput = FirstArg<
    RuntimeContractClient['storage']['credentialRedeem']
>
export type RuntimeStorageCredentialRedeem = Awaited<
    ReturnType<RuntimeContractClient['storage']['credentialRedeem']>
>
export type RuntimeStorageFreeSpaceQuery = QueryOf<
    FirstArg<RuntimeContractClient['storage']['freeSpace']>
>
export type RuntimeStorageVolumeStats = Awaited<
    ReturnType<RuntimeContractClient['storage']['freeSpace']>
>
export type RuntimeStorageVolumeStat =
    RuntimeStorageVolumeStats['volumes'][number]
export type RuntimeStorageFreeSpaceStatus = RuntimeStorageVolumeStat['status']
export type RuntimeStorageFreeSpaceWarning =
    RuntimeStorageVolumeStat['warnings'][number]
export type RuntimeStorageFreeSpaceWarningCode =
    RuntimeStorageFreeSpaceWarning['code']

export type RuntimeDatabasesList = Awaited<
    ReturnType<RuntimeContractClient['databases']['list']>
>
export type RuntimeDatabaseConnectionHelperQuery = QueryOf<
    FirstArg<RuntimeContractClient['databases']['connectionHelper']>
>
export type RuntimeDatabaseConnectionHelper = Awaited<
    ReturnType<RuntimeContractClient['databases']['connectionHelper']>
>
export type RuntimeDatabaseRotateInput = FirstArg<
    RuntimeContractClient['databases']['rotateCredentials']
>
export type RuntimeDatabaseRotate = Awaited<
    ReturnType<RuntimeContractClient['databases']['rotateCredentials']>
>
export type RuntimeDatabaseBranchesListQuery = QueryOf<
    FirstArg<RuntimeContractClient['databases']['branches']['list']>
>
export type RuntimeDatabaseBranchesList = Awaited<
    ReturnType<RuntimeContractClient['databases']['branches']['list']>
>
export type RuntimeDatabaseBranchCreateInput = FirstArg<
    RuntimeContractClient['databases']['branches']['create']
>
export type RuntimeDatabaseBranch = Awaited<
    ReturnType<RuntimeContractClient['databases']['branches']['create']>
>
export type RuntimeDatabaseBranchDelete = Awaited<
    ReturnType<RuntimeContractClient['databases']['branches']['delete']>
>
export type RuntimeDatabaseCredentialsListQuery = QueryOf<
    FirstArg<RuntimeContractClient['databases']['credentials']['list']>
>
export type RuntimeDatabaseCredentialsList = Awaited<
    ReturnType<RuntimeContractClient['databases']['credentials']['list']>
>
export type RuntimeDatabaseCredentialLease =
    RuntimeDatabaseCredentialsList['leases'][number]
export type RuntimeDatabaseCredentialLeaseStatus =
    RuntimeDatabaseCredentialLease['status']
export type RuntimeDatabaseCredentialLeaseInput = FirstArg<
    RuntimeContractClient['databases']['credentials']['lease']
>
export type RuntimeDatabaseCredentialRedeemInput = FirstArg<
    RuntimeContractClient['databases']['credentials']['redeem']
>
export type RuntimeDatabaseCredentialRedeem = Awaited<
    ReturnType<RuntimeContractClient['databases']['credentials']['redeem']>
>
export type RuntimeDatabaseCredentialRevokeInput = FirstArg<
    RuntimeContractClient['databases']['credentials']['revoke']
>
export type RuntimeDatabaseCredentialRevoke = Awaited<
    ReturnType<RuntimeContractClient['databases']['credentials']['revoke']>
>
export type RuntimeDatabaseConnectionDeliveryQuery = QueryOf<
    FirstArg<RuntimeContractClient['databases']['connectionDelivery']>
>
export type RuntimeDatabaseConnectionDelivery = Awaited<
    ReturnType<RuntimeContractClient['databases']['connectionDelivery']>
>
export type RuntimeDatabaseConnectionDeliveryFile =
    RuntimeDatabaseConnectionDelivery['files'][number]

export type RuntimeSecretsListQuery = QueryOf<
    FirstArg<RuntimeContractClient['secrets']['list']>
>
export type RuntimeSecretsList = Awaited<
    ReturnType<RuntimeContractClient['secrets']['list']>
>
export type RuntimeSecretReadInput = FirstArg<
    RuntimeContractClient['secrets']['read']
>
export type RuntimeSecretRead = Awaited<
    ReturnType<RuntimeContractClient['secrets']['read']>
>
export type RuntimeSecretRotateInput = FirstArg<
    RuntimeContractClient['secrets']['rotate']
>
export type RuntimeSecretRotate = Awaited<
    ReturnType<RuntimeContractClient['secrets']['rotate']>
>
export type RuntimeSecretWriteInput = FirstArg<
    RuntimeContractClient['secrets']['write']
>
export type RuntimeSecretWrite = Awaited<
    ReturnType<RuntimeContractClient['secrets']['write']>
>
export type RuntimeSecretBindInput = FirstArg<
    RuntimeContractClient['secrets']['bind']
>
export type RuntimeSecretBind = Awaited<
    ReturnType<RuntimeContractClient['secrets']['bind']>
>
export type RuntimeSecretBinding = RuntimeSecretBind['binding']
export type RuntimeSecretRevokeInput = FirstArg<
    RuntimeContractClient['secrets']['revoke']
>
export type RuntimeSecretRevoke = Awaited<
    ReturnType<RuntimeContractClient['secrets']['revoke']>
>

export type RuntimeStepUpIssueInput = FirstArg<
    RuntimeContractClient['secretBindings']['stepUp']['issue']
>
export type RuntimeStepUpProof = Awaited<
    ReturnType<RuntimeContractClient['secretBindings']['stepUp']['issue']>
>
export type RuntimeStepUpAction = RuntimeStepUpProof['action']

export type RuntimePlatformSecretBindingsListQuery = QueryOf<
    FirstArg<RuntimeContractClient['secretBindings']['bindings']['list']>
>
export type RuntimePlatformSecretBindingsList = Awaited<
    ReturnType<RuntimeContractClient['secretBindings']['bindings']['list']>
>
export type RuntimePlatformSecretBinding =
    RuntimePlatformSecretBindingsList['bindings'][number]
export type RuntimePlatformSecretBindingStatus =
    RuntimePlatformSecretBinding['status']
export type RuntimePlatformSecretBindingVersionMode =
    RuntimePlatformSecretBinding['versionMode']
export type RuntimeSecretBindingResolveInput = FirstArg<
    RuntimeContractClient['secretBindings']['bindings']['resolve']
>
export type RuntimeSecretBindingResolve = Awaited<
    ReturnType<RuntimeContractClient['secretBindings']['bindings']['resolve']>
>

export type RuntimeVolumeBackupListQuery = QueryOf<
    FirstArg<RuntimeContractClient['volumeBackups']['list']>
>
export type RuntimeVolumeBackupList = Awaited<
    ReturnType<RuntimeContractClient['volumeBackups']['list']>
>
export type RuntimeVolumeBackup = RuntimeVolumeBackupList['backups'][number]
export type RuntimeVolumeBackupProvider = RuntimeVolumeBackup['provider']
export type RuntimeVolumeBackupDestination = RuntimeVolumeBackup['destination']
export type RuntimeVolumeBackupCompression = RuntimeVolumeBackup['compression']
export type RuntimeVolumeBackupStatus = RuntimeVolumeBackup['status']
export type RuntimeVolumeBackupManifest = RuntimeVolumeBackup['manifest']
export type RuntimeVolumeBackupCreateInput = FirstArg<
    RuntimeContractClient['volumeBackups']['create']
>
export type RuntimeVolumeBackupCreate = Awaited<
    ReturnType<RuntimeContractClient['volumeBackups']['create']>
>
export type RuntimeVolumeBackupRun = RuntimeVolumeBackupCreate['run']
export type RuntimeVolumeBackupRunKind = RuntimeVolumeBackupRun['kind']
export type RuntimeVolumeBackupRunStatus = RuntimeVolumeBackupRun['status']
export type RuntimeVolumeBackupRestoreInput = FirstArg<
    RuntimeContractClient['volumeBackups']['restore']
>['body']
export type RuntimeVolumeBackupRestore = Awaited<
    ReturnType<RuntimeContractClient['volumeBackups']['restore']>
>
export type RuntimeVolumeBackupDrill = Awaited<
    ReturnType<RuntimeContractClient['volumeBackups']['drill']>
>
export type RuntimeVolumeBackupDelete = Awaited<
    ReturnType<RuntimeContractClient['volumeBackups']['delete']>
>

export type RuntimeVolumeSnapshotsListQuery = QueryOf<
    FirstArg<RuntimeContractClient['volumeSnapshots']['list']>
>
export type RuntimeVolumeSnapshotsList = Awaited<
    ReturnType<RuntimeContractClient['volumeSnapshots']['list']>
>
export type RuntimeVolumeSnapshotOperation =
    RuntimeVolumeSnapshotsList['operations'][number]
export type RuntimeVolumeSnapshotProvider =
    RuntimeVolumeSnapshotOperation['provider']
export type RuntimeVolumeSnapshotStatus =
    RuntimeVolumeSnapshotOperation['status']
export type RuntimeVolumeSnapshotKind = RuntimeVolumeSnapshotOperation['kind']
export type RuntimeVolumeSnapshotRefusal = NonNullable<
    RuntimeVolumeSnapshotOperation['refusal']
>
export type RuntimeVolumeSnapshotOperationEnvelope = Awaited<
    ReturnType<RuntimeContractClient['volumeSnapshots']['backup']>
>
export type RuntimeVolumeSnapshotBackupInput = FirstArg<
    RuntimeContractClient['volumeSnapshots']['backup']
>
export type RuntimeVolumeSnapshotRestoreInput = FirstArg<
    RuntimeContractClient['volumeSnapshots']['restore']
>['body']
export type RuntimeVolumeSnapshotDelete = Awaited<
    ReturnType<RuntimeContractClient['volumeSnapshots']['delete']>
>

export type RuntimeProcessLogsQuery = QueryOf<
    FirstArg<RuntimeContractClient['processes']['logs']>
>
export type RuntimeJobsListQuery = QueryOf<
    FirstArg<RuntimeContractClient['jobs']['list']>
>
export type RuntimeScheduleRunsListQuery = QueryOf<
    FirstArg<RuntimeContractClient['schedules']['runs']>
>
export type RuntimeLifecycleStreamQuery = QueryOf<
    FirstArg<RuntimeContractClient['events']['lifecycle']>
>

export type RuntimeProcessTasksApi = {
    run(
        input: RuntimeProcessTaskInput,
        options?: RuntimeCallOptions
    ): Promise<RuntimeProcessTask>
    get(
        taskId: string,
        options?: RuntimeCallOptions
    ): Promise<RuntimeProcessTask>
}

export type RuntimeProcessesPolicyApi = {
    get(options?: RuntimeCallOptions): Promise<RuntimeProcessPolicy>
    update(
        input: RuntimeProcessPolicyUpdateInput,
        options?: RuntimeCallOptions
    ): Promise<RuntimeProcessPolicy>
}

export type RuntimeProcessesApi = {
    list(options?: RuntimeCallOptions): Promise<RuntimeProcessList>
    get(
        processId: string,
        options?: RuntimeCallOptions
    ): Promise<RuntimeProcess>
    create(
        input: RuntimeProcessCreateInput,
        options?: RuntimeCallOptions
    ): Promise<RuntimeProcess>
    stop(
        processId: string,
        options?: RuntimeCallOptions
    ): Promise<RuntimeProcess>
    restart(
        processId: string,
        options?: RuntimeCallOptions
    ): Promise<RuntimeProcess>
    policy: RuntimeProcessesPolicyApi
    start(
        processId: string,
        options?: RuntimeCallOptions
    ): Promise<RuntimeProcess>
    signal(
        processId: string,
        signal: RuntimeProcessSignal | RuntimeProcessSignalName,
        options?: RuntimeCallOptions
    ): Promise<RuntimeProcess>
    logs(
        processId: string,
        query?: RuntimeProcessLogsQuery,
        options?: RuntimeStreamOptions
    ): AsyncIterable<RuntimeProcessLogLine>
    exec(
        input: RuntimeProcessExecInput,
        options?: RuntimeCallOptions
    ): Promise<RuntimeProcessExec>
    tasks: RuntimeProcessTasksApi
}

export type RuntimeJobsApi = {
    list(
        input?: RuntimeJobsListQuery,
        options?: RuntimeCallOptions
    ): Promise<RuntimeJobsList>
    get(jobId: string, options?: RuntimeCallOptions): Promise<RuntimeJob>
    create(
        input: RuntimeJobEnqueueInput,
        options?: RuntimeCallOptions
    ): Promise<RuntimeJob>
    await(
        jobId: string,
        input?: RuntimeJobAwaitInput,
        options?: RuntimeCallOptions
    ): Promise<RuntimeJob>
    cancel(jobId: string, options?: RuntimeCallOptions): Promise<RuntimeJob>
}

export type RuntimeSchedulesApi = {
    list(options?: RuntimeCallOptions): Promise<RuntimeScheduleList>
    get(
        scheduleId: string,
        options?: RuntimeCallOptions
    ): Promise<RuntimeSchedule>
    create(
        input: RuntimeScheduleCreateInput,
        options?: RuntimeCallOptions
    ): Promise<RuntimeSchedule>
    update(
        scheduleId: string,
        input: RuntimeScheduleUpdateInput,
        options?: RuntimeCallOptions
    ): Promise<RuntimeSchedule>
    delete(
        scheduleId: string,
        options?: RuntimeCallOptions
    ): Promise<RuntimeSchedule>
    pause(
        scheduleId: string,
        input?: RuntimeScheduleActionInput,
        options?: RuntimeCallOptions
    ): Promise<RuntimeSchedule>
    resume(
        scheduleId: string,
        input?: RuntimeScheduleActionInput,
        options?: RuntimeCallOptions
    ): Promise<RuntimeSchedule>
    runNow(
        scheduleId: string,
        input?: RuntimeScheduleActionInput,
        options?: RuntimeCallOptions
    ): Promise<RuntimeScheduleRun>
    runs(
        scheduleId: string,
        input?: RuntimeScheduleRunsListQuery,
        options?: RuntimeCallOptions
    ): Promise<RuntimeScheduleRunsList>
    getRun(
        scheduleId: string,
        runId: string,
        options?: RuntimeCallOptions
    ): Promise<RuntimeScheduleRun>
}

export type RuntimeEventsApi = {
    publish(
        input: RuntimeEventPublishInput,
        options?: RuntimeCallOptions
    ): Promise<RuntimeEventPublish>
    lifecycle(
        query?: RuntimeLifecycleStreamQuery,
        options?: RuntimeStreamOptions
    ): AsyncIterable<RuntimeLifecycleEvent>
}

export type RuntimePeerApi = {
    assertion(
        input: PeerAssertionMintInput,
        options?: RuntimeCallOptions
    ): Promise<PeerAssertionMintOutput>
    verify(
        input: PeerAssertionVerifyInput,
        options?: RuntimeCallOptions
    ): Promise<PeerAssertionVerifyOutput>
}

export type RuntimeAccessLogApi = {
    query(
        input?: AccessLogQuery,
        options?: RuntimeCallOptions
    ): Promise<AccessLogResponse>
    sources(options?: RuntimeCallOptions): Promise<AccessLogSourcesResponse>
}

export type RuntimeGatewayApi = {
    tokenExchange(
        input?: RuntimeGatewayTokenExchangeInput,
        options?: RuntimeCallOptions
    ): Promise<RuntimeGatewayTokenExchange>
    session(options?: RuntimeCallOptions): Promise<RuntimeGatewaySession>
    revoke(
        input?: RuntimeGatewayRevokeInput,
        options?: RuntimeCallOptions
    ): Promise<RuntimeGatewayRevoke>
}

export type RuntimeNetworkUrlsApi = {
    list(options?: RuntimeCallOptions): Promise<RuntimeAppUrls>
}

export type RuntimeNetworkHostnamesApi = {
    add(
        input: RuntimeAppHostnameAddInput,
        options?: RuntimeCallOptions
    ): Promise<RuntimeAppHostnameAdd>
    verify(
        requestId: string,
        options?: RuntimeCallOptions
    ): Promise<RuntimeAppHostnameVerify>
    remove(
        requestId: string,
        options?: RuntimeCallOptions
    ): Promise<RuntimeAppHostnameRemove>
}

export type RuntimeNetworkPortsApi = {
    list(options?: RuntimeCallOptions): Promise<RuntimeAppPortsList>
    allocate(
        input: RuntimeAppPortAllocateInput,
        options?: RuntimeCallOptions
    ): Promise<RuntimeAppPortPublication>
    expose(
        publicationId: string,
        input?: RuntimeAppPortExposeInput,
        options?: RuntimeCallOptions
    ): Promise<RuntimeAppPortPublication>
    release(
        publicationId: string,
        options?: RuntimeCallOptions
    ): Promise<RuntimeAppPortPublication>
}

export type RuntimeNetworkApi = {
    urls: RuntimeNetworkUrlsApi
    hostnames: RuntimeNetworkHostnamesApi
    ports: RuntimeNetworkPortsApi
}

export type RuntimeWebhooksInboundApi = {
    list(options?: RuntimeCallOptions): Promise<RuntimeWebhookEndpointsList>
    create(
        input: RuntimeWebhookEndpointCreateInput,
        options?: RuntimeCallOptions
    ): Promise<RuntimeWebhookEndpointCreate>
    rotateSecret(
        endpointId: string,
        input?: RuntimeWebhookEndpointRotateSecretInput,
        options?: RuntimeCallOptions
    ): Promise<RuntimeWebhookEndpointRotateSecret>
    delete(
        endpointId: string,
        options?: RuntimeCallOptions
    ): Promise<RuntimeWebhookEndpointDelete>
    deliveries(
        query?: RuntimeWebhookInboundDeliveriesQuery,
        options?: RuntimeCallOptions
    ): Promise<RuntimeWebhookInboundDeliveries>
}

export type RuntimeWebhooksOutboundApi = {
    list(options?: RuntimeCallOptions): Promise<RuntimeWebhookSubscriptionsList>
    create(
        input: RuntimeWebhookSubscriptionCreateInput,
        options?: RuntimeCallOptions
    ): Promise<RuntimeWebhookSubscriptionCreate>
    delete(
        subscriptionId: string,
        options?: RuntimeCallOptions
    ): Promise<RuntimeWebhookSubscriptionDelete>
    deliveries(
        query?: RuntimeWebhookOutboundDeliveriesQuery,
        options?: RuntimeCallOptions
    ): Promise<RuntimeWebhookOutboundDeliveries>
}

export type RuntimeWebhooksApi = {
    inbound: RuntimeWebhooksInboundApi
    outbound: RuntimeWebhooksOutboundApi
}

export type RuntimeCdnPurgesApi = {
    create(
        input: RuntimeCdnPurgeCreateInput,
        options?: RuntimeCallOptions
    ): Promise<RuntimeCdnPurgeCreate>
    list(
        query?: RuntimeCdnPurgeListQuery,
        options?: RuntimeCallOptions
    ): Promise<RuntimeCdnPurgeList>
    get(
        purgeId: string,
        options?: RuntimeCallOptions
    ): Promise<RuntimeCdnPurgeRequest>
}

export type RuntimeCdnApi = {
    purges: RuntimeCdnPurgesApi
}

export type RuntimeSidecarsApi = {
    list(options?: RuntimeCallOptions): Promise<RuntimeSidecarsList>
    create(
        input: RuntimeSidecarCreateInput,
        options?: RuntimeCallOptions
    ): Promise<RuntimeSidecar>
    get(
        sidecarId: string,
        options?: RuntimeCallOptions
    ): Promise<RuntimeSidecar>
    start(
        sidecarId: string,
        options?: RuntimeCallOptions
    ): Promise<RuntimeSidecar>
    stop(
        sidecarId: string,
        options?: RuntimeCallOptions
    ): Promise<RuntimeSidecar>
    logs(
        sidecarId: string,
        query?: RuntimeSidecarLogsQuery,
        options?: RuntimeCallOptions
    ): Promise<RuntimeSidecarLogs>
    remove(
        sidecarId: string,
        options?: RuntimeCallOptions
    ): Promise<RuntimeSidecarRemove>
}

export type RuntimeLogStreamQuery = {
    readonly level?: 'info' | 'warn' | 'error' | undefined
    readonly stream?: 'stdout' | 'stderr' | undefined
    readonly after?: string | undefined
    readonly tail?: number | undefined
    readonly follow?: boolean | undefined
}

/**
 * Accept both the wire query object and the contract's detailed `{ query }`
 * envelope; the node agent's OpenAPI procedure takes the derived query fields.
 */
export type RuntimeLogStreamInput =
    | RuntimeLogStreamQuery
    | { readonly query?: RuntimeLogStreamQuery | undefined }

export type RuntimeMetaApi = {
    info(options?: RuntimeCallOptions): Promise<RuntimeInfo>
    whoami(options?: RuntimeCallOptions): Promise<RuntimeWhoami>
    deployment(options?: RuntimeCallOptions): Promise<RuntimeMetaDeployment>
}

export type RuntimeDiscoveryApi = {
    resolve(
        input: RuntimeDiscoveryResolveInput,
        options?: RuntimeCallOptions
    ): Promise<RuntimeDiscoveryResolveOutput>
    list(
        input: RuntimeDiscoveryListInput,
        options?: RuntimeCallOptions
    ): Promise<RuntimeDiscoveryListOutput>
    wait(
        input: RuntimeDiscoveryWaitInput,
        options?: RuntimeCallOptions
    ): Promise<RuntimeDiscoveryWaitOutput>
    waitFor(
        name: string,
        options?: RuntimeDiscoveryWaitForOptions & RuntimeCallOptions
    ): Promise<RuntimeDiscoveryWaitOutput>
}

export type RuntimeConfigWatchInput = {
    readonly after?: string | undefined
}

export type RuntimeConfigApi = {
    get(options?: RuntimeCallOptions): Promise<RuntimeConfigSnapshot>
    all(options?: RuntimeCallOptions): Promise<RuntimeConfigSnapshot>
    watch(
        input?: RuntimeConfigWatchInput,
        options?: RuntimeStreamOptions
    ): AsyncIterable<RuntimeConfigWatchEvent>
    history(
        input?: RuntimeConfigHistoryQuery,
        options?: RuntimeCallOptions
    ): Promise<RuntimeConfigHistoryPage>
    watchPoll(
        input?: RuntimeConfigWatchPollQuery,
        options?: RuntimeCallOptions
    ): Promise<RuntimeConfigWatchPollResponse>
}

export type RuntimeFlagsSnapshotInput = {
    readonly subjectId?: string | undefined
} & RuntimeCallOptions

export type RuntimeFlagSubject =
    | string
    | {
          readonly id?: string | undefined
          readonly subjectId?: string | undefined
      }

export type RuntimeFlagEvaluateOptions = {
    readonly fallback: RuntimeFlagValue
    readonly subjectId?: string | undefined
    readonly subject?: RuntimeFlagSubject | undefined
} & RuntimeCallOptions

export type RuntimeFlagsWatchInput = {
    readonly after?: string | undefined
    readonly subjectId?: string | undefined
}

export interface RuntimeFlagsApi {
    snapshot(
        input?: RuntimeFlagsSnapshotInput,
        options?: RuntimeCallOptions
    ): Promise<RuntimeFlagSnapshot>
    evaluate(
        input: RuntimeFlagEvaluateInput,
        options?: RuntimeCallOptions
    ): Promise<RuntimeFlagEvaluation>
    evaluate(
        key: string,
        options: RuntimeFlagEvaluateOptions,
        callOptions?: RuntimeCallOptions
    ): Promise<RuntimeFlagEvaluation>
    watch(
        input?: RuntimeFlagsWatchInput,
        options?: RuntimeStreamOptions
    ): AsyncIterable<RuntimeFlagWatchEvent>
    history(
        input?: RuntimeFlagHistoryQuery,
        options?: RuntimeCallOptions
    ): Promise<RuntimeFlagHistoryPage>
    watchPoll(
        input?: RuntimeFlagWatchPollQuery,
        options?: RuntimeCallOptions
    ): Promise<RuntimeFlagWatchPollResponse>
    evaluateBatch(
        input: RuntimeFlagEvaluateBatchInput,
        options?: RuntimeCallOptions
    ): Promise<RuntimeFlagEvaluateBatchOutput>
}

export type RuntimeLogsApi = {
    query(
        input: RuntimeLogsQueryInput,
        options?: RuntimeCallOptions
    ): Promise<RuntimeLogsQueryOutput>
    stream(
        input?: RuntimeLogStreamInput,
        options?: RuntimeStreamOptions
    ): AsyncIterable<RuntimeLogLine>
    emit(
        input: RuntimeLogEmitInput,
        options?: RuntimeCallOptions
    ): Promise<RuntimeLogEmitResult>
    history(
        input?: RuntimeLogHistoryQuery,
        options?: RuntimeCallOptions
    ): Promise<RuntimeLogHistoryPage>
    historyStream(
        input?: RuntimeLogHistoryStreamQuery,
        options?: RuntimeStreamOptions
    ): AsyncIterable<RuntimeLogHistoryLine>
    /** Alias of `historyStream` with the plain `after` cursor argument. */
    resume(
        cursor: string,
        input?: RuntimeLogHistoryStreamQuery,
        options?: RuntimeStreamOptions
    ): AsyncIterable<RuntimeLogHistoryLine>
    /** Structured live tail stream; resume with `after` / Last-Event-ID. */
    tail(
        input?: RuntimeLogTailQuery,
        options?: RuntimeStreamOptions
    ): AsyncIterable<RuntimeLogTailEvent>
}

export type RuntimeMetricsScrapeConfigApi = {
    get(options?: RuntimeCallOptions): Promise<RuntimeMetricScrapeConfig>
    set(
        input: RuntimeMetricScrapeConfigSetInput,
        options?: RuntimeCallOptions
    ): Promise<RuntimeMetricScrapeConfig>
    delete(
        options?: RuntimeCallOptions
    ): Promise<RuntimeMetricScrapeConfigDeleteResult>
}

export type RuntimeMetricsApi = {
    catalog(options?: RuntimeCallOptions): Promise<RuntimeMetricsCatalog>
    series(
        input: RuntimeMetricsSeriesInput,
        options?: RuntimeCallOptions
    ): Promise<RuntimeMetricsSeries>
    scrape(options?: RuntimeCallOptions): Promise<RuntimeMetricsScrape>
    emit(
        input: RuntimeMetricEmitInput,
        options?: RuntimeCallOptions
    ): Promise<RuntimeMetricEmitResult>
    stream(
        input?: RuntimeMetricStreamQuery,
        options?: RuntimeStreamOptions
    ): AsyncIterable<RuntimeMetricStreamEvent>
    scrapeConfig: RuntimeMetricsScrapeConfigApi
}

export type RuntimeMetricsCollectorsApi = {
    list(options?: RuntimeCallOptions): Promise<RuntimeMetricCollectors>
    run(
        collectorId: string,
        input?: RuntimeMetricCollectorRunInput,
        options?: RuntimeCallOptions
    ): Promise<RuntimeMetricCollectorRunResult>
}

export type RuntimeUsageApi = {
    get(
        input?: RuntimeUsageQuery,
        options?: RuntimeCallOptions
    ): Promise<RuntimeUsage>
}

export type RuntimeHealthApi = {
    get(
        input?: RuntimeHealthHistoryQuery,
        options?: RuntimeCallOptions
    ): Promise<RuntimeHealthHistoryPage>
    report(
        input: RuntimeHealthReportInput,
        options?: RuntimeCallOptions
    ): Promise<RuntimeHealthReport>
}

export type RuntimeStorageApi = {
    volumes(
        input?: RuntimeStorageVolumesInput,
        options?: RuntimeCallOptions
    ): Promise<RuntimeStorageVolumes>
    presignGet(
        input: RuntimeStoragePresignInput,
        options?: RuntimeCallOptions
    ): Promise<RuntimeStoragePresign>
    presignPut(
        input: RuntimeStoragePresignInput,
        options?: RuntimeCallOptions
    ): Promise<RuntimeStoragePresign>
    redeemCredential(
        input: RuntimeStorageCredentialRedeemInput,
        options?: RuntimeCallOptions
    ): Promise<RuntimeStorageCredentialRedeem>
    freeSpace(
        input?: RuntimeStorageFreeSpaceQuery,
        options?: RuntimeCallOptions
    ): Promise<RuntimeStorageVolumeStats>
}

export type RuntimeDatabaseBranchesApi = {
    list(
        input?: RuntimeDatabaseBranchesListQuery,
        options?: RuntimeCallOptions
    ): Promise<RuntimeDatabaseBranchesList>
    create(
        input: RuntimeDatabaseBranchCreateInput,
        options?: RuntimeCallOptions
    ): Promise<RuntimeDatabaseBranch>
    remove(
        branchId: string,
        options?: RuntimeCallOptions
    ): Promise<RuntimeDatabaseBranchDelete>
}

export type RuntimeDatabaseCredentialsApi = {
    list(
        input?: RuntimeDatabaseCredentialsListQuery,
        options?: RuntimeCallOptions
    ): Promise<RuntimeDatabaseCredentialsList>
    lease(
        input?: RuntimeDatabaseCredentialLeaseInput,
        options?: RuntimeCallOptions
    ): Promise<RuntimeDatabaseCredentialLease>
    redeem(
        input: RuntimeDatabaseCredentialRedeemInput,
        options?: RuntimeCallOptions
    ): Promise<RuntimeDatabaseCredentialRedeem>
    revoke(
        input: RuntimeDatabaseCredentialRevokeInput,
        options?: RuntimeCallOptions
    ): Promise<RuntimeDatabaseCredentialRevoke>
}

export type RuntimeDatabasesApi = {
    list(options?: RuntimeCallOptions): Promise<RuntimeDatabasesList>
    connectionHelper(
        input?: RuntimeDatabaseConnectionHelperQuery,
        options?: RuntimeCallOptions
    ): Promise<RuntimeDatabaseConnectionHelper>
    rotateCredentials(
        input?: RuntimeDatabaseRotateInput,
        options?: RuntimeCallOptions
    ): Promise<RuntimeDatabaseRotate>
    credentials: RuntimeDatabaseCredentialsApi
    connectionDelivery(
        input?: RuntimeDatabaseConnectionDeliveryQuery,
        options?: RuntimeCallOptions
    ): Promise<RuntimeDatabaseConnectionDelivery>
    branches: RuntimeDatabaseBranchesApi
}

export type RuntimeSecretsApi = {
    list(
        input?: RuntimeSecretsListQuery,
        options?: RuntimeCallOptions
    ): Promise<RuntimeSecretsList>
    read(
        input: RuntimeSecretReadInput,
        options?: RuntimeCallOptions
    ): Promise<RuntimeSecretRead>
    rotate(
        input: RuntimeSecretRotateInput,
        options?: RuntimeCallOptions
    ): Promise<RuntimeSecretRotate>
    write(
        input: RuntimeSecretWriteInput,
        options?: RuntimeCallOptions
    ): Promise<RuntimeSecretWrite>
    bind(
        input: RuntimeSecretBindInput,
        options?: RuntimeCallOptions
    ): Promise<RuntimeSecretBind>
    revoke(
        input: RuntimeSecretRevokeInput,
        options?: RuntimeCallOptions
    ): Promise<RuntimeSecretRevoke>
}

export type RuntimeVolumeBackupsApi = {
    list(
        input?: RuntimeVolumeBackupListQuery,
        options?: RuntimeCallOptions
    ): Promise<RuntimeVolumeBackupList>
    get(
        backupId: string,
        options?: RuntimeCallOptions
    ): Promise<RuntimeVolumeBackup>
    create(
        input: RuntimeVolumeBackupCreateInput,
        options?: RuntimeCallOptions
    ): Promise<RuntimeVolumeBackupCreate>
    restore(
        backupId: string,
        input: RuntimeVolumeBackupRestoreInput,
        options?: RuntimeCallOptions
    ): Promise<RuntimeVolumeBackupRestore>
    drill(
        backupId: string,
        options?: RuntimeCallOptions
    ): Promise<RuntimeVolumeBackupDrill>
    delete(
        backupId: string,
        options?: RuntimeCallOptions
    ): Promise<RuntimeVolumeBackupDelete>
}

export type RuntimeSecretBindingsApi = {
    bindings: {
        list(
            input?: RuntimePlatformSecretBindingsListQuery,
            options?: RuntimeCallOptions
        ): Promise<RuntimePlatformSecretBindingsList>
        resolve(
            input: RuntimeSecretBindingResolveInput,
            options?: RuntimeCallOptions
        ): Promise<RuntimeSecretBindingResolve>
    }
    stepUp: {
        issue(
            input: RuntimeStepUpIssueInput,
            options?: RuntimeCallOptions
        ): Promise<RuntimeStepUpProof>
    }
}

export type RuntimeVolumeSnapshotsApi = {
    list(
        input?: RuntimeVolumeSnapshotsListQuery,
        options?: RuntimeCallOptions
    ): Promise<RuntimeVolumeSnapshotsList>
    backup(
        input: RuntimeVolumeSnapshotBackupInput,
        options?: RuntimeCallOptions
    ): Promise<RuntimeVolumeSnapshotOperationEnvelope>
    restore(
        operationId: string,
        input: RuntimeVolumeSnapshotRestoreInput,
        options?: RuntimeCallOptions
    ): Promise<RuntimeVolumeSnapshotOperationEnvelope>
    delete(
        operationId: string,
        options?: RuntimeCallOptions
    ): Promise<RuntimeVolumeSnapshotDelete>
}

type CallFeature =
    | 'identity'
    | 'discovery'
    | 'config'
    | 'flags'
    | 'logs'
    | 'metrics'
    | 'usage'
    | 'health'
    | 'storage'
    | 'database'
    | 'secrets'
    | 'processes'
    | 'jobs'
    | 'schedules'
    | 'events'
    | 'auth'
    | 'access_log'
    | 'gateway'
    | 'network'
    | 'webhooks'
    | 'cdn'
    | 'sidecars'

type SseStreamSpec<T> = {
    readonly feature: CallFeature
    readonly procedure: readonly string[]
    readonly noun: string
    readonly itemName: string
    readonly buildUrl: (cursor: string | undefined) => string
    readonly initialCursor: (
        options: ResolvedStreamOptions
    ) => string | undefined
    readonly parse: (value: unknown) => T | undefined
    readonly cursorOf?: (event: T) => string | undefined
}

/** The one transport shape with a lifetime the SDK can end. */
type ClosableFetch = FetchLike & { readonly close: () => void }

const CALL_OPTIONS_SYMBOL: unique symbol = Symbol('runtime-sdk.call-options')

type FriendlyCallOptions = {
    readonly signal?: AbortSignal
    readonly context: { readonly [CALL_OPTIONS_SYMBOL]: RuntimeCallOptions }
}

function friendlyOptions(options: RuntimeCallOptions): FriendlyCallOptions {
    return {
        ...(options.signal === undefined ? {} : { signal: options.signal }),
        context: { [CALL_OPTIONS_SYMBOL]: options },
    }
}

function readLinkCallOptions(value: unknown): RuntimeCallOptions {
    if (typeof value !== 'object' || value === null) return {}
    const context = (value as { readonly context?: unknown }).context
    if (typeof context !== 'object' || context === null) return {}
    const callOptions = (
        context as { readonly [CALL_OPTIONS_SYMBOL]?: unknown }
    )[CALL_OPTIONS_SYMBOL]
    if (typeof callOptions !== 'object' || callOptions === null) return {}
    return callOptions
}

/**
 * Only an SDK-created transport has `close()`; a caller's fetch may not, and
 * it belongs to the caller either way.
 */
function hasClose(value: FetchLike): value is ClosableFetch {
    return 'close' in value && typeof value.close === 'function'
}

function isUnixSocket(path: string): boolean {
    try {
        return statSync(path).isSocket()
    } catch {
        // ENOENT (not deployed here), EACCES (someone else's directory) and
        // ENOTDIR all answer the same question the same way: not usable now.
        return false
    }
}

function nonNegative(
    name: string,
    value: number | undefined,
    fallback: number
): number {
    if (value === undefined) return fallback
    if (!Number.isSafeInteger(value) || value < 0) {
        throw new TypeError(`${name} must be a non-negative integer.`)
    }
    return value
}

function positive(
    name: string,
    value: number | undefined,
    fallback: number
): number {
    if (value === undefined) return fallback
    if (!Number.isSafeInteger(value) || value < 1) {
        throw new TypeError(`${name} must be a positive integer.`)
    }
    return value
}

type ResolvedStreamOptions = {
    readonly signal: AbortSignal | undefined
    readonly lastEventId: string | undefined
    readonly onEventId: ((eventId: string) => void) | undefined
    readonly maxReconnectAttempts: number
    readonly heartbeatTimeoutMs: number
    readonly maxBufferEvents: number
    readonly maxBufferBytes: number
    readonly backoffBaseMs: number
    readonly backoffMaxMs: number
    readonly idempotencyKey: string | undefined
    readonly subjectId: string | undefined
    readonly traceparent: string | undefined
    readonly ifNoneMatch: string | undefined
    readonly ifModifiedSince: string | undefined
    readonly headers: Readonly<Record<string, string>> | undefined
}

function streamQueryOf(
    input: RuntimeLogStreamInput | undefined
): RuntimeLogStreamQuery {
    if (input === undefined) return {}
    if (
        typeof input === 'object' &&
        'query' in input &&
        typeof input.query === 'object'
    ) {
        return input.query
    }
    return input as RuntimeLogStreamQuery
}

function streamUrl(
    query: RuntimeLogStreamQuery,
    cursor: string | undefined
): string {
    const params = new URLSearchParams()
    if (query.level !== undefined) params.set('level', query.level)
    if (query.stream !== undefined) params.set('stream', query.stream)
    if (query.tail !== undefined) params.set('tail', String(query.tail))
    if (query.follow !== undefined) params.set('follow', String(query.follow))
    const after = cursor ?? query.after
    if (after !== undefined && after !== '') params.set('after', after)
    const search = params.toString()
    return `/api/v1/logs/stream${search === '' ? '' : `?${search}`}`
}

function historyStreamUrl(
    query: RuntimeLogHistoryStreamQuery,
    cursor: string | undefined
): string {
    const params = new URLSearchParams()
    if (query.level !== undefined) params.set('level', query.level)
    if (query.stream !== undefined) params.set('stream', query.stream)
    if (query.tail !== undefined) params.set('tail', String(query.tail))
    if (query.text !== undefined) params.set('text', query.text)
    if (query.fields !== undefined) params.set('fields', query.fields)
    const after = cursor ?? query.after
    if (after !== undefined && after !== '') params.set('after', after)
    const search = params.toString()
    return `/api/v1/logs/history/stream${search === '' ? '' : `?${search}`}`
}

function processLogsStreamUrl(
    processId: string,
    query: RuntimeProcessLogsQuery,
    cursor: string | undefined
): string {
    const params = new URLSearchParams()
    if (query.tail !== undefined) params.set('tail', String(query.tail))
    if (query.limit !== undefined) params.set('limit', String(query.limit))
    const after = cursor ?? query.after
    if (after !== undefined && after !== '') params.set('after', after)
    const search = params.toString()
    return `/api/v1/processes/${encodeURIComponent(processId)}/logs${search === '' ? '' : `?${search}`}`
}

function lifecycleStreamUrl(
    query: RuntimeLifecycleStreamQuery,
    cursor: string | undefined
): string {
    const params = new URLSearchParams()
    if (query.tail !== undefined) params.set('tail', String(query.tail))
    if (query.category !== undefined) params.set('category', query.category)
    const after = cursor ?? query.after
    if (after !== undefined && after !== '') params.set('after', after)
    const search = params.toString()
    return `/api/v1/events/lifecycle${search === '' ? '' : `?${search}`}`
}

function isoQueryValue(value: Date | string): string {
    return value instanceof Date ? value.toISOString() : value
}

function logTailStreamUrl(
    query: RuntimeLogTailQuery,
    cursor: string | undefined
): string {
    const params = new URLSearchParams()
    if (query.mode !== undefined) params.set('mode', query.mode)
    if (query.level !== undefined) params.set('level', query.level)
    if (query.stream !== undefined) params.set('stream', query.stream)
    if (query.text !== undefined) params.set('text', query.text)
    if (query.fields !== undefined) params.set('fields', query.fields)
    if (query.since !== undefined)
        params.set('since', isoQueryValue(query.since))
    if (query.until !== undefined)
        params.set('until', isoQueryValue(query.until))
    if (query.tail !== undefined) params.set('tail', String(query.tail))
    if (query.follow !== undefined) params.set('follow', String(query.follow))
    if (query.maxBuffer !== undefined)
        params.set('maxBuffer', String(query.maxBuffer))
    const after = cursor ?? query.after
    if (after !== undefined && after !== '') params.set('after', after)
    const search = params.toString()
    return `/api/v1/logs/tail${search === '' ? '' : `?${search}`}`
}

function metricStreamUrl(
    query: RuntimeMetricStreamQuery,
    cursor: string | undefined
): string {
    const params = new URLSearchParams()
    if (query.metric !== undefined) params.set('metric', query.metric)
    if (query.labels !== undefined) params.set('labels', query.labels)
    if (query.tail !== undefined) params.set('tail', String(query.tail))
    if (query.follow !== undefined) params.set('follow', String(query.follow))
    if (query.mode !== undefined) params.set('mode', query.mode)
    if (query.bucketSeconds !== undefined)
        params.set('bucketSeconds', String(query.bucketSeconds))
    if (query.since !== undefined)
        params.set('since', isoQueryValue(query.since))
    if (query.until !== undefined)
        params.set('until', isoQueryValue(query.until))
    const after = cursor ?? query.after
    if (after !== undefined && after !== '') params.set('after', after)
    const search = params.toString()
    return `/api/v1/metrics/stream${search === '' ? '' : `?${search}`}`
}

function metricStreamEventCursor(
    event: RuntimeMetricStreamEvent
): string | undefined {
    if (event.type === 'end') return event.cursor
    if (event.type === 'sample') {
        return event.cursor
    }
    return undefined
}

function logTailEventCursor(event: RuntimeLogTailEvent): string | undefined {
    if (event.type === 'line') return event.line.cursor
    if (event.type === 'end') return event.cursor ?? undefined
    return undefined
}

function abortError(noun = 'log'): RuntimeAbortError {
    return new RuntimeAbortError(`The ${noun} stream was aborted.`)
}

function sleepAbortable(
    delayMs: number,
    signal: AbortSignal,
    noun = 'log'
): Promise<void> {
    if (signal.aborted) return Promise.reject(abortError(noun))
    return new Promise<void>((resolve, reject) => {
        const timer = setTimeout(() => {
            signal.removeEventListener('abort', onAbort)
            resolve()
        }, delayMs)
        const onAbort = (): void => {
            clearTimeout(timer)
            reject(abortError(noun))
        }
        signal.addEventListener('abort', onAbort, { once: true })
    })
}

const HEARTBEAT_ABORT = Symbol('runtime-sdk.heartbeat-abort')

function parseJsonLine(data: string): unknown {
    try {
        return JSON.parse(data) as unknown
    } catch {
        return undefined
    }
}

function isJsonObject(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function watchUrl(path: string, cursor: string | undefined): string {
    const params = new URLSearchParams()
    if (cursor !== undefined && cursor !== '') params.set('after', cursor)
    const search = params.toString()
    return `${path}${search === '' ? '' : `?${search}`}`
}

function jsonObjectParser<T>(value: unknown): T | undefined {
    return isJsonObject(value) ? (value as T) : undefined
}

function subjectIdOf(
    subjectId: string | undefined,
    subject: RuntimeFlagSubject | undefined
): string | undefined {
    if (subjectId !== undefined) return subjectId
    if (typeof subject === 'string') return subject
    return subject?.subjectId ?? subject?.id
}

/**
 * The typed client for the Runtime API: oRPC `OpenAPILink` over a Unix socket.
 *
 * The constructor never touches the platform. A process may import this module
 * and build a client before the runtime is present (a config module evaluated
 * at boot, a test harness), so absence is reported by `isAvailable()` and by a
 * precise `PlatformAbsentError` on the first call — never by a throw here and
 * never by a silent no-op.
 */
export class RuntimeClient {
    /** The socket this client targets (the configured path, or the default). */
    readonly socketPath: string
    /** The deadline for one unary call in milliseconds; `0` means none. */
    readonly timeoutMs: number
    /** The contract's meta procedures, typed from the shared contract. */
    readonly meta: RuntimeMetaApi
    /** The contract's discovery procedures, typed from the shared contract. */
    readonly discovery: RuntimeDiscoveryApi
    /** The contract's config procedures, typed from the shared contract. */
    readonly config: RuntimeConfigApi
    /** The contract's feature flag procedures, typed from the shared contract. */
    readonly flags: RuntimeFlagsApi
    /** The contract's log procedures, typed from the shared contract. */
    readonly logs: RuntimeLogsApi
    /** The contract's metrics procedures, typed from the shared contract. */
    readonly metrics: RuntimeMetricsApi
    /** The contract's metric collector procedures, typed from the shared contract. */
    readonly metricsCollectors: RuntimeMetricsCollectorsApi
    /** The contract's usage procedures, typed from the shared contract. */
    readonly usage: RuntimeUsageApi
    /** The contract's health procedures, typed from the shared contract. */
    readonly health: RuntimeHealthApi
    /** The contract's storage procedures, typed from the shared contract. */
    readonly storage: RuntimeStorageApi
    /** The contract's database procedures, typed from the shared contract. */
    readonly databases: RuntimeDatabasesApi
    /** The contract's secrets procedures, typed from the shared contract. */
    readonly secrets: RuntimeSecretsApi
    /** The contract's volume backup procedures, typed from the shared contract. */
    readonly volumeBackups: RuntimeVolumeBackupsApi
    /** The contract's platform secret binding procedures, typed from the shared contract. */
    readonly secretBindings: RuntimeSecretBindingsApi
    /** The contract's volume snapshot procedures, typed from the shared contract. */
    readonly volumeSnapshots: RuntimeVolumeSnapshotsApi
    /** The contract's process procedures, typed from the shared contract. */
    readonly processes: RuntimeProcessesApi
    /** The contract's background job procedures, typed from the shared contract. */
    readonly jobs: RuntimeJobsApi
    /** The contract's schedule procedures, typed from the shared contract. */
    readonly schedules: RuntimeSchedulesApi
    /** The contract's lifecycle event procedures, typed from the shared contract. */
    readonly events: RuntimeEventsApi
    /** The peer workload auth procedures, typed from the shared contract. */
    readonly peer: RuntimePeerApi
    /** The own-service access-log query procedure, typed from the shared contract. */
    readonly accessLog: RuntimeAccessLogApi
    /** The remote gateway auth procedures, typed from the shared contract. */
    readonly gateway: RuntimeGatewayApi
    /** The app URL, hostname and public port procedures, typed from the shared contract. */
    readonly network: RuntimeNetworkApi
    /** The inbound and outbound webhook procedures, typed from the shared contract. */
    readonly webhooks: RuntimeWebhooksApi
    /** The CDN purge self-service procedures, typed from the shared contract. */
    readonly cdn: RuntimeCdnApi
    /** The dynamic sidecar procedures, typed from the shared contract. */
    readonly sidecars: RuntimeSidecarsApi

    private readonly resolved: ResolvedRuntimeOptions
    private readonly api: RuntimeContractClient
    private readonly transport: FetchLike
    private readonly ownsTransport: boolean
    private readonly closeTransport: (() => void) | undefined
    /**
     * One controller for the client's lifetime. `close()` aborts it, which
     * cancels every in-flight call and stream through the signal combined per
     * request.
     */
    private readonly lifecycle = new AbortController()
    private closed = false
    private closePromise: Promise<void> | undefined
    private negotiation: Promise<RuntimeInfo> | undefined

    constructor(options: RuntimeClientOptions = {}) {
        const resolved = resolveRuntimeOptions(options)
        this.resolved = resolved
        this.socketPath = resolved.socketPath
        this.timeoutMs = resolved.timeoutMs

        // A custom fetch belongs to the caller: `close()` must not destroy a
        // transport the SDK did not create, and that fetch may have no close().
        this.ownsTransport = options.fetch === undefined
        const transport =
            options.fetch ??
            unixSocketFetch({
                socketPath: resolved.socketPath,
                // Static redaction seeds only: the request helper resolves and
                // redacts the per-call token (including a rotated file token).
                token: resolved.token ?? resolved.environmentToken,
                // Timeout is enforced per call by the client so per-call
                // `timeoutMs` can override the default for unary calls, and
                // streams are governed by heartbeat silence instead.
                timeoutMs: 0,
            })
        this.transport = transport
        this.closeTransport =
            this.ownsTransport && hasClose(transport)
                ? transport.close.bind(transport)
                : undefined

        const link = new OpenAPILink(runtimeAppContract, {
            // A fetch URL must be absolute. The transport keeps only the path
            // and query, so this origin is a placeholder with no TCP meaning.
            origin: 'http://deployer',
            // The node agent mounts the handler at `/api`; every procedure
            // already carries `/v1/...`. Nothing here duplicates either.
            url: '/api',
            fetch: (url, init, linkOptions, path) =>
                this.request(url, init, path, readLinkCallOptions(linkOptions)),
            headers: () => ({
                'x-deployer-runtime-version': String(RUNTIME_PROTOCOL_VERSION),
            }),
            // The link decodes an error response AFTER `fetch` resolves, so an
            // HTTP refusal (an `ORPCError`) is raised outside `request`. This
            // interceptor wraps the whole call — encode, transport, decode —
            // and is the one seam that sees that error. `request` normalizes
            // the transport failures it does see; normalization is idempotent
            // for the errors that cross both layers.
            interceptors: [
                async (interceptorOptions) => {
                    const callOptions = readLinkCallOptions(
                        interceptorOptions.context
                    )
                    try {
                        return await interceptorOptions.next()
                    } catch (error) {
                        throw normalizeRuntimeError(error, {
                            token: this.currentToken(),
                            timeoutMs: callOptions.timeoutMs ?? this.timeoutMs,
                            procedure: interceptorOptions.path,
                            socketPath: this.socketPath,
                            callerSignal:
                                callOptions.signal ?? interceptorOptions.signal,
                        })
                    }
                },
            ],
        })

        const api = createORPCClient<RuntimeContractClient>(link)
        this.api = api
        // `bind` is reserved by oRPC's recursive client proxy (Function.bind),
        // so reach the `secrets.bind` procedure through a path-scoped client.
        const bindSecretProcedure = createORPCClient(link, {
            path: ['secrets', 'bind'],
        }) as unknown as (
            input: RuntimeSecretBindInput,
            options: FriendlyCallOptions
        ) => Promise<RuntimeSecretBind>

        this.meta = {
            info: (options) => this.info(options),
            whoami: (options) => this.whoami(options),
            deployment: (options) => this.deployment(options),
        }
        this.discovery = {
            resolve: (input, options) =>
                this.callProcedure<RuntimeDiscoveryResolveOutput>(
                    'discovery',
                    options,
                    (friendly) => this.api.discovery.resolve(input, friendly)
                ),
            list: (input, options) =>
                this.callProcedure<RuntimeDiscoveryListOutput>(
                    'discovery',
                    options,
                    (friendly) => this.api.discovery.list(input, friendly)
                ),
            wait: (input, options) =>
                this.callProcedure<RuntimeDiscoveryWaitOutput>(
                    'discovery',
                    options,
                    (friendly) => this.api.discovery.wait(input, friendly)
                ),
            waitFor: (name, options) => this.waitForService(name, options),
        }
        this.config = {
            get: (options) => this.getConfig(options),
            all: (options) => this.getConfig(options),
            watch: (input, streamOptions) =>
                this.createSseStream<RuntimeConfigWatchEvent>(
                    {
                        feature: 'config',
                        procedure: ['config', 'watch'],
                        noun: 'config',
                        itemName: 'config event',
                        buildUrl: (cursor) =>
                            watchUrl('/api/v1/config/watch', cursor),
                        initialCursor: (resolved) =>
                            input?.after ?? resolved.lastEventId,
                        parse: jsonObjectParser,
                    },
                    streamOptions
                ),
            history: (input, options) =>
                this.callProcedure<RuntimeConfigHistoryPage>(
                    'config',
                    options,
                    (friendly) =>
                        this.api.config.history(
                            { query: input ?? {} },
                            friendly
                        )
                ),
            watchPoll: (input, options) =>
                this.callProcedure<RuntimeConfigWatchPollResponse>(
                    'config',
                    options,
                    (friendly) =>
                        this.api.config.watchPoll(
                            { query: input ?? {} },
                            friendly
                        )
                ),
        }
        this.flags = {
            snapshot: (input, options) => this.snapshotFlags(input, options),
            evaluate: (
                inputOrKey: RuntimeFlagEvaluateInput | string,
                optionsOrCallOptions?:
                    RuntimeFlagEvaluateOptions | RuntimeCallOptions,
                maybeCallOptions?: RuntimeCallOptions
            ) => {
                if (typeof inputOrKey === 'string') {
                    const evaluateOptions = (optionsOrCallOptions ??
                        {}) as RuntimeFlagEvaluateOptions
                    const subjectId = subjectIdOf(
                        evaluateOptions.subjectId,
                        evaluateOptions.subject
                    )
                    const input: RuntimeFlagEvaluateInput = {
                        key: inputOrKey,
                        fallback: evaluateOptions.fallback,
                        ...(subjectId === undefined ? {} : { subjectId }),
                    }
                    const callOptions: RuntimeCallOptions = {
                        ...evaluateOptions,
                        ...(maybeCallOptions ?? {}),
                        ...(subjectId === undefined ? {} : { subjectId }),
                    }
                    return this.callProcedure<RuntimeFlagEvaluation>(
                        'flags',
                        callOptions,
                        (friendly) => this.api.flags.evaluate(input, friendly)
                    )
                }
                const baseOptions = maybeCallOptions ?? optionsOrCallOptions
                const subjectId = baseOptions?.subjectId ?? inputOrKey.subjectId
                const input: RuntimeFlagEvaluateInput =
                    subjectId === undefined ||
                    inputOrKey.subjectId === subjectId
                        ? inputOrKey
                        : { ...inputOrKey, subjectId }
                const callOptions: RuntimeCallOptions = {
                    ...(baseOptions ?? {}),
                    ...(subjectId === undefined ? {} : { subjectId }),
                }
                return this.callProcedure<RuntimeFlagEvaluation>(
                    'flags',
                    callOptions,
                    (friendly) => this.api.flags.evaluate(input, friendly)
                )
            },
            watch: (input, streamOptions) => {
                const subjectId = input?.subjectId ?? streamOptions?.subjectId
                return this.createSseStream<RuntimeFlagWatchEvent>(
                    {
                        feature: 'flags',
                        procedure: ['flags', 'watch'],
                        noun: 'flag',
                        itemName: 'flag event',
                        buildUrl: (cursor) =>
                            watchUrl('/api/v1/flags/watch', cursor),
                        initialCursor: (resolved) =>
                            input?.after ?? resolved.lastEventId,
                        parse: jsonObjectParser,
                    },
                    subjectId === undefined
                        ? streamOptions
                        : { ...streamOptions, subjectId }
                )
            },
            history: (input, options) => {
                const subjectId = input?.subjectId ?? options?.subjectId
                const callOptions =
                    subjectId === undefined
                        ? options
                        : { ...(options ?? {}), subjectId }
                return this.callProcedure<RuntimeFlagHistoryPage>(
                    'flags',
                    callOptions,
                    (friendly) =>
                        this.api.flags.history({ query: input ?? {} }, friendly)
                )
            },
            watchPoll: (input, options) => {
                const subjectId = input?.subjectId ?? options?.subjectId
                const callOptions =
                    subjectId === undefined
                        ? options
                        : { ...(options ?? {}), subjectId }
                return this.callProcedure<RuntimeFlagWatchPollResponse>(
                    'flags',
                    callOptions,
                    (friendly) =>
                        this.api.flags.watchPoll(
                            { query: input ?? {} },
                            friendly
                        )
                )
            },
            evaluateBatch: (input, options) => {
                const subjectId = input.subjectId ?? options?.subjectId
                const body =
                    subjectId === undefined || input.subjectId === subjectId
                        ? input
                        : { ...input, subjectId }
                const callOptions =
                    subjectId === undefined
                        ? options
                        : { ...(options ?? {}), subjectId }
                return this.callProcedure<RuntimeFlagEvaluateBatchOutput>(
                    'flags',
                    callOptions,
                    (friendly) => this.api.flags.evaluateBatch(body, friendly)
                )
            },
        }
        this.logs = {
            query: (input, options) =>
                this.callProcedure<RuntimeLogsQueryOutput>(
                    'logs',
                    options,
                    (friendly) => this.api.logs.query(input, friendly)
                ),
            stream: (input, streamOptions) =>
                this.createLogStream(input, streamOptions),
            emit: (input, options) =>
                this.callProcedure<RuntimeLogEmitResult>(
                    'logs',
                    options,
                    (friendly) => this.api.logs.emit(input, friendly)
                ),
            history: (input, options) =>
                this.callProcedure<RuntimeLogHistoryPage>(
                    'logs',
                    options,
                    (friendly) =>
                        this.api.logs.history({ query: input ?? {} }, friendly)
                ),
            historyStream: (input, streamOptions) =>
                this.createLogHistoryStream(input, streamOptions),
            resume: (cursor, input, streamOptions) =>
                this.createLogHistoryStream(
                    { ...(input ?? {}), after: cursor },
                    streamOptions
                ),
            tail: (input, streamOptions) =>
                this.createLogTailStream(input, streamOptions),
        }
        this.metrics = {
            catalog: (options) =>
                this.callProcedure<RuntimeMetricsCatalog>(
                    'metrics',
                    options,
                    (friendly) => this.api.metrics.catalog({}, friendly)
                ),
            series: (input, options) => {
                const { labels, ...rest } = input
                const query = {
                    ...rest,
                    ...(typeof labels === 'string'
                        ? { labels }
                        : labels === undefined
                          ? {}
                          : { labels: JSON.stringify(labels) }),
                }
                return this.callProcedure<RuntimeMetricsSeries>(
                    'metrics',
                    options,
                    (friendly) => this.api.metrics.series({ query }, friendly)
                )
            },
            scrape: (options) =>
                this.callProcedure<RuntimeMetricsScrape>(
                    'metrics',
                    options,
                    (friendly) => this.api.metrics.scrape({}, friendly)
                ),
            emit: (input, options) =>
                this.callProcedure<RuntimeMetricEmitResult>(
                    'metrics',
                    options,
                    (friendly) => this.api.metrics.emit(input, friendly)
                ),
            stream: (input, streamOptions) =>
                this.createMetricStream(input, streamOptions),
            scrapeConfig: {
                get: (options) =>
                    this.callProcedure<RuntimeMetricScrapeConfig>(
                        'metrics',
                        options,
                        (friendly) =>
                            this.api.metrics.scrapeConfig.get({}, friendly)
                    ),
                set: (input, options) =>
                    this.callProcedure<RuntimeMetricScrapeConfig>(
                        'metrics',
                        options,
                        (friendly) =>
                            this.api.metrics.scrapeConfig.set(input, friendly)
                    ),
                delete: (options) =>
                    this.callProcedure<RuntimeMetricScrapeConfigDeleteResult>(
                        'metrics',
                        options,
                        (friendly) =>
                            this.api.metrics.scrapeConfig.delete({}, friendly)
                    ),
            },
        }
        this.metricsCollectors = {
            list: (options) =>
                this.callProcedure<RuntimeMetricCollectors>(
                    'metrics',
                    options,
                    (friendly) => this.api.metricsCollectors.list({}, friendly)
                ),
            run: (collectorId, input, options) =>
                this.callProcedure<RuntimeMetricCollectorRunResult>(
                    'metrics',
                    options,
                    (friendly) =>
                        this.api.metricsCollectors.run(
                            {
                                params: { collectorId },
                                body: input ?? {},
                            },
                            friendly
                        )
                ),
        }
        this.usage = {
            get: (input, options) =>
                this.callProcedure<RuntimeUsage>('usage', options, (friendly) =>
                    this.api.usage.get({ query: input ?? {} }, friendly)
                ),
        }
        this.health = {
            get: (input, options) =>
                this.callProcedure<RuntimeHealthHistoryPage>(
                    'health',
                    options,
                    (friendly) =>
                        this.api.health.get({ query: input ?? {} }, friendly)
                ),
            report: (input, options) =>
                this.callProcedure<RuntimeHealthReport>(
                    'health',
                    options,
                    (friendly) => this.api.health.report(input, friendly)
                ),
        }
        this.storage = {
            volumes: (input, options) =>
                this.callProcedure<RuntimeStorageVolumes>(
                    'storage',
                    options,
                    (friendly) =>
                        this.api.storage.volumes(
                            { query: input ?? {} },
                            friendly
                        )
                ),
            presignGet: (input, options) =>
                this.callProcedure<RuntimeStoragePresign>(
                    'storage',
                    options,
                    (friendly) => this.api.storage.presignGet(input, friendly)
                ),
            presignPut: (input, options) =>
                this.callProcedure<RuntimeStoragePresign>(
                    'storage',
                    options,
                    (friendly) => this.api.storage.presignPut(input, friendly)
                ),
            redeemCredential: (input, options) =>
                this.callProcedure<RuntimeStorageCredentialRedeem>(
                    'storage',
                    options,
                    (friendly) =>
                        this.api.storage.credentialRedeem(input, friendly)
                ),
            freeSpace: (input, options) =>
                this.callProcedure<RuntimeStorageVolumeStats>(
                    'storage',
                    options,
                    (friendly) =>
                        this.api.storage.freeSpace(
                            { query: input ?? {} },
                            friendly
                        )
                ),
        }
        this.databases = {
            list: (options) =>
                this.callProcedure<RuntimeDatabasesList>(
                    'database',
                    options,
                    (friendly) => this.api.databases.list({}, friendly)
                ),
            connectionHelper: (input, options) =>
                this.callProcedure<RuntimeDatabaseConnectionHelper>(
                    'database',
                    options,
                    (friendly) =>
                        this.api.databases.connectionHelper(
                            { query: input ?? {} },
                            friendly
                        )
                ),
            rotateCredentials: (input, options) =>
                this.callProcedure<RuntimeDatabaseRotate>(
                    'database',
                    options,
                    (friendly) =>
                        this.api.databases.rotateCredentials(
                            input ?? {},
                            friendly
                        )
                ),
            credentials: {
                list: (input, options) =>
                    this.callProcedure<RuntimeDatabaseCredentialsList>(
                        'database',
                        options,
                        (friendly) =>
                            this.api.databases.credentials.list(
                                { query: input ?? {} },
                                friendly
                            )
                    ),
                lease: (input, options) =>
                    this.callProcedure<RuntimeDatabaseCredentialLease>(
                        'database',
                        options,
                        (friendly) =>
                            this.api.databases.credentials.lease(
                                input ?? {},
                                friendly
                            )
                    ),
                redeem: (input, options) =>
                    this.callProcedure<RuntimeDatabaseCredentialRedeem>(
                        'database',
                        options,
                        (friendly) =>
                            this.api.databases.credentials.redeem(
                                input,
                                friendly
                            )
                    ),
                revoke: (input, options) =>
                    this.callProcedure<RuntimeDatabaseCredentialRevoke>(
                        'database',
                        options,
                        (friendly) =>
                            this.api.databases.credentials.revoke(
                                input,
                                friendly
                            )
                    ),
            },
            connectionDelivery: (input, options) =>
                this.callProcedure<RuntimeDatabaseConnectionDelivery>(
                    'database',
                    options,
                    (friendly) =>
                        this.api.databases.connectionDelivery(
                            { query: input ?? {} },
                            friendly
                        )
                ),
            branches: {
                list: (input, options) =>
                    this.callProcedure<RuntimeDatabaseBranchesList>(
                        'database',
                        options,
                        (friendly) =>
                            this.api.databases.branches.list(
                                { query: input ?? {} },
                                friendly
                            )
                    ),
                create: (input, options) =>
                    this.callProcedure<RuntimeDatabaseBranch>(
                        'database',
                        options,
                        (friendly) =>
                            this.api.databases.branches.create(input, friendly)
                    ),
                remove: (branchId, options) =>
                    this.callProcedure<RuntimeDatabaseBranchDelete>(
                        'database',
                        options,
                        (friendly) =>
                            this.api.databases.branches.delete(
                                { params: { branchId } },
                                friendly
                            )
                    ),
            },
        }
        this.secrets = {
            list: (input, options) =>
                this.callProcedure<RuntimeSecretsList>(
                    'secrets',
                    options,
                    (friendly) =>
                        this.api.secrets.list({ query: input ?? {} }, friendly)
                ),
            read: (input, options) =>
                this.callProcedure<RuntimeSecretRead>(
                    'secrets',
                    options,
                    (friendly) => this.api.secrets.read(input, friendly)
                ),
            rotate: (input, options) =>
                this.callProcedure<RuntimeSecretRotate>(
                    'secrets',
                    options,
                    (friendly) => this.api.secrets.rotate(input, friendly)
                ),
            write: (input, options) =>
                this.callProcedure<RuntimeSecretWrite>(
                    'secrets',
                    options,
                    (friendly) => this.api.secrets.write(input, friendly)
                ),
            bind: (input, options) =>
                this.callProcedure<RuntimeSecretBind>(
                    'secrets',
                    options,
                    (friendly) => bindSecretProcedure(input, friendly)
                ),
            revoke: (input, options) =>
                this.callProcedure<RuntimeSecretRevoke>(
                    'secrets',
                    options,
                    (friendly) => this.api.secrets.revoke(input, friendly)
                ),
        }
        this.volumeBackups = {
            list: (input, options) =>
                this.callProcedure<RuntimeVolumeBackupList>(
                    'storage',
                    options,
                    (friendly) =>
                        this.api.volumeBackups.list(
                            { query: input ?? {} },
                            friendly
                        )
                ),
            get: (backupId, options) =>
                this.callProcedure<RuntimeVolumeBackup>(
                    'storage',
                    options,
                    (friendly) =>
                        this.api.volumeBackups.get(
                            { params: { backupId } },
                            friendly
                        )
                ),
            create: (input, options) =>
                this.callProcedure<RuntimeVolumeBackupCreate>(
                    'storage',
                    options,
                    (friendly) => this.api.volumeBackups.create(input, friendly)
                ),
            restore: (backupId, input, options) =>
                this.callProcedure<RuntimeVolumeBackupRestore>(
                    'storage',
                    options,
                    (friendly) =>
                        this.api.volumeBackups.restore(
                            {
                                params: { backupId },
                                body: input,
                            },
                            friendly
                        )
                ),
            drill: (backupId, options) =>
                this.callProcedure<RuntimeVolumeBackupDrill>(
                    'storage',
                    options,
                    (friendly) =>
                        this.api.volumeBackups.drill(
                            { params: { backupId } },
                            friendly
                        )
                ),
            delete: (backupId, options) =>
                this.callProcedure<RuntimeVolumeBackupDelete>(
                    'storage',
                    options,
                    (friendly) =>
                        this.api.volumeBackups.delete(
                            { params: { backupId } },
                            friendly
                        )
                ),
        }
        this.secretBindings = {
            bindings: {
                list: (input, options) =>
                    this.callProcedure<RuntimePlatformSecretBindingsList>(
                        'secrets',
                        options,
                        (friendly) =>
                            this.api.secretBindings.bindings.list(
                                { query: input ?? {} },
                                friendly
                            )
                    ),
                resolve: (input, options) =>
                    this.callProcedure<RuntimeSecretBindingResolve>(
                        'secrets',
                        options,
                        (friendly) =>
                            this.api.secretBindings.bindings.resolve(
                                input,
                                friendly
                            )
                    ),
            },
            stepUp: {
                issue: (input, options) =>
                    this.callProcedure<RuntimeStepUpProof>(
                        'secrets',
                        options,
                        (friendly) =>
                            this.api.secretBindings.stepUp.issue(
                                input,
                                friendly
                            )
                    ),
            },
        }
        this.volumeSnapshots = {
            list: (input, options) =>
                this.callProcedure<RuntimeVolumeSnapshotsList>(
                    'storage',
                    options,
                    (friendly) =>
                        this.api.volumeSnapshots.list(
                            { query: input ?? {} },
                            friendly
                        )
                ),
            backup: (input, options) =>
                this.callProcedure<RuntimeVolumeSnapshotOperationEnvelope>(
                    'storage',
                    options,
                    (friendly) =>
                        this.api.volumeSnapshots.backup(input, friendly)
                ),
            restore: (operationId, input, options) =>
                this.callProcedure<RuntimeVolumeSnapshotOperationEnvelope>(
                    'storage',
                    options,
                    (friendly) =>
                        this.api.volumeSnapshots.restore(
                            {
                                params: { operationId },
                                body: input,
                            },
                            friendly
                        )
                ),
            delete: (operationId, options) =>
                this.callProcedure<RuntimeVolumeSnapshotDelete>(
                    'storage',
                    options,
                    (friendly) =>
                        this.api.volumeSnapshots.delete(
                            { params: { operationId } },
                            friendly
                        )
                ),
        }
        this.processes = {
            list: (options) =>
                this.callProcedure<RuntimeProcessList>(
                    'processes',
                    options,
                    (friendly) => this.api.processes.list({}, friendly)
                ),
            get: (processId, options) =>
                this.callProcedure<RuntimeProcess>(
                    'processes',
                    options,
                    (friendly) =>
                        this.api.processes.get(
                            { params: { processId } },
                            friendly
                        )
                ),
            create: (input, options) =>
                this.callProcedure<RuntimeProcess>(
                    'processes',
                    options,
                    (friendly) => this.api.processes.create(input, friendly)
                ),
            stop: (processId, options) =>
                this.callProcedure<RuntimeProcess>(
                    'processes',
                    options,
                    (friendly) =>
                        this.api.processes.stop(
                            { params: { processId } },
                            friendly
                        )
                ),
            restart: (processId, options) =>
                this.callProcedure<RuntimeProcess>(
                    'processes',
                    options,
                    (friendly) =>
                        this.api.processes.restart(
                            { params: { processId } },
                            friendly
                        )
                ),
            policy: {
                get: (options) =>
                    this.callProcedure<RuntimeProcessPolicy>(
                        'processes',
                        options,
                        (friendly) =>
                            this.api.processes.policy.get({}, friendly)
                    ),
                update: (input, options) =>
                    this.callProcedure<RuntimeProcessPolicy>(
                        'processes',
                        options,
                        (friendly) =>
                            this.api.processes.policy.update(input, friendly)
                    ),
            },
            start: (processId, options) =>
                this.callProcedure<RuntimeProcess>(
                    'processes',
                    options,
                    (friendly) =>
                        this.api.processes.start(
                            { params: { processId } },
                            friendly
                        )
                ),
            signal: (processId, signal, options) =>
                this.callProcedure<RuntimeProcess>(
                    'processes',
                    options,
                    (friendly) =>
                        this.api.processes.signal(
                            {
                                params: { processId },
                                body:
                                    typeof signal === 'string'
                                        ? { signal }
                                        : signal,
                            },
                            friendly
                        )
                ),
            logs: (processId, query, streamOptions) =>
                this.createProcessLogsStream(processId, query, streamOptions),
            exec: (input, options) =>
                this.callProcedure<RuntimeProcessExec>(
                    'processes',
                    options,
                    (friendly) => this.api.processes.exec(input, friendly)
                ),
            tasks: {
                run: (input, options) =>
                    this.callProcedure<RuntimeProcessTask>(
                        'processes',
                        options,
                        (friendly) =>
                            this.api.processes.tasks.run(input, friendly)
                    ),
                get: (taskId, options) =>
                    this.callProcedure<RuntimeProcessTask>(
                        'processes',
                        options,
                        (friendly) =>
                            this.api.processes.tasks.get(
                                { params: { taskId } },
                                friendly
                            )
                    ),
            },
        }
        this.jobs = {
            list: (input, options) =>
                this.callProcedure<RuntimeJobsList>(
                    'jobs',
                    options,
                    (friendly) =>
                        this.api.jobs.list({ query: input ?? {} }, friendly)
                ),
            get: (jobId, options) =>
                this.callProcedure<RuntimeJob>('jobs', options, (friendly) =>
                    this.api.jobs.get({ params: { jobId } }, friendly)
                ),
            create: (input, options) =>
                this.callProcedure<RuntimeJob>('jobs', options, (friendly) =>
                    this.api.jobs.create(input, friendly)
                ),
            await: (jobId, input, options) =>
                this.callProcedure<RuntimeJob>('jobs', options, (friendly) =>
                    this.api.jobs.await(
                        {
                            params: { jobId },
                            body: input ?? {},
                        },
                        friendly
                    )
                ),
            cancel: (jobId, options) =>
                this.callProcedure<RuntimeJob>('jobs', options, (friendly) =>
                    this.api.jobs.cancel({ params: { jobId } }, friendly)
                ),
        }
        this.schedules = {
            list: (options) =>
                this.callProcedure<RuntimeScheduleList>(
                    'schedules',
                    options,
                    (friendly) => this.api.schedules.list({}, friendly)
                ),
            get: (scheduleId, options) =>
                this.callProcedure<RuntimeSchedule>(
                    'schedules',
                    options,
                    (friendly) =>
                        this.api.schedules.get(
                            { params: { scheduleId } },
                            friendly
                        )
                ),
            create: (input, options) =>
                this.callProcedure<RuntimeSchedule>(
                    'schedules',
                    options,
                    (friendly) => this.api.schedules.create(input, friendly)
                ),
            update: (scheduleId, input, options) =>
                this.callProcedure<RuntimeSchedule>(
                    'schedules',
                    options,
                    (friendly) =>
                        this.api.schedules.update(
                            {
                                params: { scheduleId },
                                body: input,
                            },
                            friendly
                        )
                ),
            delete: (scheduleId, options) =>
                this.callProcedure<RuntimeSchedule>(
                    'schedules',
                    options,
                    (friendly) =>
                        this.api.schedules.delete(
                            { params: { scheduleId } },
                            friendly
                        )
                ),
            pause: (scheduleId, input, options) =>
                this.callProcedure<RuntimeSchedule>(
                    'schedules',
                    options,
                    (friendly) =>
                        this.api.schedules.pause(
                            {
                                params: { scheduleId },
                                body: input ?? {},
                            },
                            friendly
                        )
                ),
            resume: (scheduleId, input, options) =>
                this.callProcedure<RuntimeSchedule>(
                    'schedules',
                    options,
                    (friendly) =>
                        this.api.schedules.resume(
                            {
                                params: { scheduleId },
                                body: input ?? {},
                            },
                            friendly
                        )
                ),
            runNow: (scheduleId, input, options) =>
                this.callProcedure<RuntimeScheduleRun>(
                    'schedules',
                    options,
                    (friendly) =>
                        this.api.schedules.runNow(
                            {
                                params: { scheduleId },
                                body: input ?? {},
                            },
                            friendly
                        )
                ),
            runs: (scheduleId, input, options) =>
                this.callProcedure<RuntimeScheduleRunsList>(
                    'schedules',
                    options,
                    (friendly) =>
                        this.api.schedules.runs(
                            {
                                params: { scheduleId },
                                query: input ?? {},
                            },
                            friendly
                        )
                ),
            getRun: (scheduleId, runId, options) =>
                this.callProcedure<RuntimeScheduleRun>(
                    'schedules',
                    options,
                    (friendly) =>
                        this.api.schedules.getRun(
                            { params: { scheduleId, runId } },
                            friendly
                        )
                ),
        }
        this.events = {
            publish: (input, options) =>
                this.callProcedure<RuntimeEventPublish>(
                    'events',
                    options,
                    (friendly) => this.api.events.publish(input, friendly)
                ),
            lifecycle: (query, streamOptions) =>
                this.createLifecycleStream(query, streamOptions),
        }
        this.peer = {
            assertion: (input, options) =>
                this.callProcedure<PeerAssertionMintOutput>(
                    'auth',
                    options,
                    (friendly) => this.api.peer.assertion(input, friendly)
                ),
            verify: (input, options) =>
                this.callProcedure<PeerAssertionVerifyOutput>(
                    'auth',
                    options,
                    (friendly) => this.api.peer.verify(input, friendly)
                ),
        }
        this.accessLog = {
            query: (input, options) =>
                this.callProcedure<AccessLogResponse>(
                    'access_log',
                    options,
                    (friendly) =>
                        this.api.accessLog.query(
                            { query: input ?? {} },
                            friendly
                        )
                ),
            sources: (options) =>
                this.callProcedure<AccessLogSourcesResponse>(
                    'access_log',
                    options,
                    (friendly) => this.api.accessLog.sources({}, friendly)
                ),
        }
        this.gateway = {
            tokenExchange: (input, options) =>
                this.callProcedure<RuntimeGatewayTokenExchange>(
                    'gateway',
                    options,
                    (friendly) =>
                        this.api.gateway.tokenExchange(input ?? {}, friendly)
                ),
            session: (options) =>
                this.callProcedure<RuntimeGatewaySession>(
                    'gateway',
                    options,
                    (friendly) => this.api.gateway.session({}, friendly)
                ),
            revoke: (input, options) =>
                this.callProcedure<RuntimeGatewayRevoke>(
                    'gateway',
                    options,
                    (friendly) => this.api.gateway.revoke(input ?? {}, friendly)
                ),
        }
        this.network = {
            urls: {
                list: (options) =>
                    this.callProcedure<RuntimeAppUrls>(
                        'network',
                        options,
                        (friendly) => this.api.network.urls.list({}, friendly)
                    ),
            },
            hostnames: {
                add: (input, options) =>
                    this.callProcedure<RuntimeAppHostnameAdd>(
                        'network',
                        options,
                        (friendly) =>
                            this.api.network.hostnames.add(input, friendly)
                    ),
                verify: (requestId, options) =>
                    this.callProcedure<RuntimeAppHostnameVerify>(
                        'network',
                        options,
                        (friendly) =>
                            this.api.network.hostnames.verify(
                                { params: { requestId } },
                                friendly
                            )
                    ),
                remove: (requestId, options) =>
                    this.callProcedure<RuntimeAppHostnameRemove>(
                        'network',
                        options,
                        (friendly) =>
                            this.api.network.hostnames.remove(
                                { params: { requestId } },
                                friendly
                            )
                    ),
            },
            ports: {
                list: (options) =>
                    this.callProcedure<RuntimeAppPortsList>(
                        'network',
                        options,
                        (friendly) => this.api.network.ports.list({}, friendly)
                    ),
                allocate: (input, options) =>
                    this.callProcedure<RuntimeAppPortPublication>(
                        'network',
                        options,
                        (friendly) =>
                            this.api.network.ports.allocate(input, friendly)
                    ),
                expose: (publicationId, input, options) =>
                    this.callProcedure<RuntimeAppPortPublication>(
                        'network',
                        options,
                        (friendly) =>
                            this.api.network.ports.expose(
                                {
                                    params: { publicationId },
                                    body: input ?? {},
                                },
                                friendly
                            )
                    ),
                release: (publicationId, options) =>
                    this.callProcedure<RuntimeAppPortPublication>(
                        'network',
                        options,
                        (friendly) =>
                            this.api.network.ports.release(
                                { params: { publicationId } },
                                friendly
                            )
                    ),
            },
        }
        this.webhooks = {
            inbound: {
                list: (options) =>
                    this.callProcedure<RuntimeWebhookEndpointsList>(
                        'webhooks',
                        options,
                        (friendly) =>
                            this.api.webhooks.inbound.list({}, friendly)
                    ),
                create: (input, options) =>
                    this.callProcedure<RuntimeWebhookEndpointCreate>(
                        'webhooks',
                        options,
                        (friendly) =>
                            this.api.webhooks.inbound.create(input, friendly)
                    ),
                rotateSecret: (endpointId, input, options) =>
                    this.callProcedure<RuntimeWebhookEndpointRotateSecret>(
                        'webhooks',
                        options,
                        (friendly) =>
                            this.api.webhooks.inbound.rotateSecret(
                                {
                                    params: { endpointId },
                                    body: input ?? {},
                                },
                                friendly
                            )
                    ),
                delete: (endpointId, options) =>
                    this.callProcedure<RuntimeWebhookEndpointDelete>(
                        'webhooks',
                        options,
                        (friendly) =>
                            this.api.webhooks.inbound.delete(
                                { params: { endpointId } },
                                friendly
                            )
                    ),
                deliveries: (query, options) =>
                    this.callProcedure<RuntimeWebhookInboundDeliveries>(
                        'webhooks',
                        options,
                        (friendly) =>
                            this.api.webhooks.inbound.deliveries(
                                { query: query ?? {} },
                                friendly
                            )
                    ),
            },
            outbound: {
                list: (options) =>
                    this.callProcedure<RuntimeWebhookSubscriptionsList>(
                        'webhooks',
                        options,
                        (friendly) =>
                            this.api.webhooks.outbound.list({}, friendly)
                    ),
                create: (input, options) =>
                    this.callProcedure<RuntimeWebhookSubscriptionCreate>(
                        'webhooks',
                        options,
                        (friendly) =>
                            this.api.webhooks.outbound.create(input, friendly)
                    ),
                delete: (subscriptionId, options) =>
                    this.callProcedure<RuntimeWebhookSubscriptionDelete>(
                        'webhooks',
                        options,
                        (friendly) =>
                            this.api.webhooks.outbound.delete(
                                { params: { subscriptionId } },
                                friendly
                            )
                    ),
                deliveries: (query, options) =>
                    this.callProcedure<RuntimeWebhookOutboundDeliveries>(
                        'webhooks',
                        options,
                        (friendly) =>
                            this.api.webhooks.outbound.deliveries(
                                { query: query ?? {} },
                                friendly
                            )
                    ),
            },
        }
        this.cdn = {
            purges: {
                create: (input, options) =>
                    this.callProcedure<RuntimeCdnPurgeCreate>(
                        'cdn',
                        options,
                        (friendly) =>
                            this.api.cdn.purges.create(input, friendly)
                    ),
                list: (query, options) =>
                    this.callProcedure<RuntimeCdnPurgeList>(
                        'cdn',
                        options,
                        (friendly) =>
                            this.api.cdn.purges.list(
                                { query: query ?? {} },
                                friendly
                            )
                    ),
                get: (purgeId, options) =>
                    this.callProcedure<RuntimeCdnPurgeRequest>(
                        'cdn',
                        options,
                        (friendly) =>
                            this.api.cdn.purges.get(
                                { params: { purgeId } },
                                friendly
                            )
                    ),
            },
        }
        this.sidecars = {
            list: (options) =>
                this.callProcedure<RuntimeSidecarsList>(
                    'sidecars',
                    options,
                    (friendly) => this.api.sidecars.list({}, friendly)
                ),
            create: (input, options) =>
                this.callProcedure<RuntimeSidecar>(
                    'sidecars',
                    options,
                    (friendly) => this.api.sidecars.create(input, friendly)
                ),
            get: (sidecarId, options) =>
                this.callProcedure<RuntimeSidecar>(
                    'sidecars',
                    options,
                    (friendly) =>
                        this.api.sidecars.get(
                            { params: { sidecarId } },
                            friendly
                        )
                ),
            start: (sidecarId, options) =>
                this.callProcedure<RuntimeSidecar>(
                    'sidecars',
                    options,
                    (friendly) =>
                        this.api.sidecars.start(
                            { params: { sidecarId } },
                            friendly
                        )
                ),
            stop: (sidecarId, options) =>
                this.callProcedure<RuntimeSidecar>(
                    'sidecars',
                    options,
                    (friendly) =>
                        this.api.sidecars.stop(
                            { params: { sidecarId } },
                            friendly
                        )
                ),
            logs: (sidecarId, query, options) =>
                this.callProcedure<RuntimeSidecarLogs>(
                    'sidecars',
                    options,
                    (friendly) =>
                        this.api.sidecars.logs(
                            {
                                params: { sidecarId },
                                query: query ?? {},
                            },
                            friendly
                        )
                ),
            remove: (sidecarId, options) =>
                this.callProcedure<RuntimeSidecarRemove>(
                    'sidecars',
                    options,
                    (friendly) =>
                        this.api.sidecars.remove(
                            { params: { sidecarId } },
                            friendly
                        )
                ),
        }
    }

    /** Who the runtime is serving; the only call that returns scopes. */
    whoami(options?: RuntimeCallOptions): Promise<RuntimeWhoami> {
        return this.callProcedure<RuntimeWhoami>(
            'identity',
            options,
            (friendly) => this.api.meta.whoami({}, friendly)
        )
    }

    /** The protocol range and features this runtime supports. */
    info(options?: RuntimeCallOptions): Promise<RuntimeInfo> {
        const callOptions = resolveCallOptions(options)
        if (!this.resolved.autoNegotiate) {
            return this.invokeRawInfo(callOptions)
        }
        return this.negotiate(callOptions)
    }

    /** The deployment this runtime is currently serving. */
    deployment(options?: RuntimeCallOptions): Promise<RuntimeDeployment> {
        return this.callProcedure<RuntimeDeployment>(
            'identity',
            options,
            (friendly) => this.api.meta.deployment({}, friendly)
        )
    }

    private getConfig(
        options?: RuntimeCallOptions
    ): Promise<RuntimeConfigSnapshot> {
        return this.callProcedure<RuntimeConfigSnapshot>(
            'config',
            options,
            (friendly) => this.api.config.get({}, friendly)
        )
    }

    private waitForService(
        name: string,
        options?: RuntimeDiscoveryWaitForOptions & RuntimeCallOptions
    ): Promise<RuntimeDiscoveryWaitOutput> {
        const {
            timeoutMs: waitTimeoutMs,
            pollIntervalMs,
            ...callOptions
        } = options ?? {}
        const query = {
            ...(waitTimeoutMs === undefined
                ? {}
                : { timeoutMs: waitTimeoutMs }),
            ...(pollIntervalMs === undefined ? {} : { pollIntervalMs }),
        }
        return this.discovery.wait(
            {
                params: { name },
                ...(Object.keys(query).length === 0 ? {} : { query }),
            },
            callOptions
        )
    }

    private snapshotFlags(
        input?: RuntimeFlagsSnapshotInput,
        options?: RuntimeCallOptions
    ): Promise<RuntimeFlagSnapshot> {
        const subjectId = input?.subjectId ?? options?.subjectId
        const callOptions: RuntimeCallOptions = {
            ...(input ?? {}),
            ...(options ?? {}),
            ...(subjectId === undefined ? {} : { subjectId }),
        }
        return this.callProcedure<RuntimeFlagSnapshot>(
            'flags',
            callOptions,
            (friendly) => this.api.flags.snapshot({}, friendly)
        )
    }

    /**
     * A cheap, synchronous hint: is a call worth attempting right now?
     *
     * Checks the declaration, the protocol, the socket file and the credential
     * — without dialing the socket, which is what makes it usable in a startup
     * branch. A `true` result is not a guarantee (the agent can still refuse
     * or race a close); the call's typed error remains the source of truth.
     */
    isAvailable(): boolean {
        if (this.closed) return false
        if (!this.resolved.socketConfigured) return false
        if (this.resolved.protocolVersion !== RUNTIME_PROTOCOL_VERSION) {
            return false
        }
        if (!isUnixSocket(this.resolved.socketPath)) return false
        // One read per check: a rotation is picked up on the next check.
        return this.currentToken() !== undefined
    }

    /**
     * End the client's lifetime. Idempotent: the first call closes, later calls
     * await the same promise. After it, `ensureReady()` reports a closed client
     * and `isAvailable()` is false.
     */
    close(): Promise<void> {
        this.closePromise ??= this.finishClose()
        return this.closePromise
    }

    [Symbol.asyncDispose](): Promise<void> {
        return this.close()
    }

    private finishClose(): Promise<void> {
        // Set before aborting so a request that starts during `close()` fails
        // as closed instead of racing a transport that is being destroyed.
        this.closed = true
        this.lifecycle.abort()
        this.closeTransport?.()
        return Promise.resolve()
    }

    private async callProcedure<T>(
        feature: CallFeature,
        options: RuntimeCallOptions | undefined,
        invoke: (friendly: FriendlyCallOptions) => Promise<T>
    ): Promise<T> {
        const callOptions = resolveCallOptions(options)
        if (this.resolved.autoNegotiate) {
            const advertised = await this.negotiate(callOptions)
            this.assertFeature(feature, advertised)
        }
        return await invoke(friendlyOptions(callOptions))
    }

    private invokeRawInfo(
        callOptions: RuntimeCallOptions
    ): Promise<RuntimeInfo> {
        return this.api.meta.info({}, friendlyOptions(callOptions))
    }

    private negotiate(callOptions: RuntimeCallOptions): Promise<RuntimeInfo> {
        if (this.negotiation !== undefined) return this.negotiation
        const promise = this.invokeRawInfo(callOptions).then((info) => {
            this.validateNegotiation(info)
            return info
        })
        this.negotiation = promise
        promise.catch(() => {
            if (this.negotiation === promise) this.negotiation = undefined
        })
        return promise
    }

    private validateNegotiation(info: RuntimeInfo): void {
        const sdkVersion: number = RUNTIME_PROTOCOL_VERSION
        if (
            sdkVersion < info.minProtocolVersion ||
            sdkVersion > info.maxProtocolVersion
        ) {
            throw new RuntimeProtocolError({
                expectedVersion: String(sdkVersion),
                actualVersion: String(info.protocolVersion),
                minVersion: String(info.minProtocolVersion),
                maxVersion: String(info.maxProtocolVersion),
                reason: 'version-mismatch',
                source: 'server',
                message: `The Deployer Runtime API accepts runtime protocol ${String(info.minProtocolVersion)}..${String(info.maxProtocolVersion)}; this SDK requires ${String(sdkVersion)}.`,
            })
        }
    }

    private assertFeature(feature: CallFeature, info: RuntimeInfo): void {
        const features = info.features as readonly string[]
        if (features.includes(feature)) return
        throw new RuntimeProtocolError({
            expectedVersion: String(RUNTIME_PROTOCOL_VERSION),
            actualVersion: String(info.protocolVersion),
            minVersion: String(info.minProtocolVersion),
            maxVersion: String(info.maxProtocolVersion),
            reason: 'feature-unsupported',
            feature,
            supportedFeatures: features,
            source: 'server',
        })
    }

    /**
     * Everything that must be true before a byte reaches the socket.
     *
     * Runs per request, not once in the constructor: the token file can rotate,
     * and a caller may build the client before the platform is ready and call
     * it after. A missing prerequisite never reaches the handler and never
     * silently succeeds — it is the typed error the caller asked about.
     *
     * Token precedence, highest first:
     *   1. `resolved.token` — the explicit `token` option;
     *   2. `readTokenFile(resolved.tokenFile)` — the explicit `tokenFile`, else
     *      `DEPLOYER_RUNTIME_TOKEN_FILE`, else
     *      `/run/deployer-runtime-token/token`;
     *   3. `resolved.environmentToken` — legacy `DEPLOYER_RUNTIME_TOKEN`, only
     *      when the token file is unreadable or empty.
     * The file is read on every request so a rotated credential is picked up
     * without rebuilding the client. Rotation overlap (`_PREVIOUS`) stays a
     * writer-side concern; this client reads only the current token file.
     */
    private ensureReady(): string {
        if (this.closed) {
            throw new RuntimeAbortError('The RuntimeClient is closed.')
        }
        if (!this.resolved.socketConfigured) {
            throw new PlatformAbsentError('DEPLOYER_RUNTIME_SOCKET')
        }
        if (this.resolved.protocolVersion !== RUNTIME_PROTOCOL_VERSION) {
            throw new PlatformProtocolError({
                expectedVersion: String(RUNTIME_PROTOCOL_VERSION),
                actualVersion:
                    this.resolved.protocolDeclared ??
                    String(this.resolved.protocolVersion),
                reason: 'version-mismatch',
            })
        }
        const token = this.currentToken()
        if (token === undefined) {
            throw new PlatformAbsentError('DEPLOYER_RUNTIME_TOKEN')
        }
        return token
    }

    private currentToken(): string | undefined {
        return (
            this.resolved.token ??
            readTokenFile(this.resolved.tokenFile) ??
            this.resolved.environmentToken
        )
    }

    /**
     * One authenticated round trip.
     *
     * The guard runs first, so absence and protocol mismatch are answered
     * without touching the socket. The credential is resolved per request (not
     * captured in the link) and only ever set as a bearer header: never in the
     * URL, a log, or an error body.
     */
    private async request(
        url: string,
        init: RequestInit,
        path: readonly string[],
        callOptions: RuntimeCallOptions
    ): Promise<Response> {
        const token = this.ensureReady()

        const headers = new Headers(init.headers)
        for (const [name, value] of Object.entries(callOptions.headers ?? {})) {
            headers.set(name, value)
        }
        headers.set('authorization', `Bearer ${token}`)
        headers.set(
            'x-deployer-runtime-version',
            String(RUNTIME_PROTOCOL_VERSION)
        )
        if (callOptions.idempotencyKey !== undefined) {
            headers.set('Idempotency-Key', callOptions.idempotencyKey)
        }
        if (callOptions.subjectId !== undefined) {
            headers.set('x-deployer-subject-id', callOptions.subjectId)
        }
        if (callOptions.traceparent !== undefined) {
            headers.set('traceparent', callOptions.traceparent)
        }
        if (callOptions.timeoutMs !== undefined) {
            headers.set('x-deployer-timeout-ms', String(callOptions.timeoutMs))
        }
        if (callOptions.ifNoneMatch !== undefined) {
            headers.set(RUNTIME_IF_NONE_MATCH_HEADER, callOptions.ifNoneMatch)
        }
        if (callOptions.ifModifiedSince !== undefined) {
            headers.set(
                RUNTIME_IF_MODIFIED_SINCE_HEADER,
                callOptions.ifModifiedSince
            )
        }

        const callerSignal = callOptions.signal ?? init.signal ?? undefined
        const signals: AbortSignal[] = [this.lifecycle.signal]
        if (init.signal !== undefined && init.signal !== null) {
            signals.push(init.signal)
        }
        if (callOptions.signal !== undefined) {
            signals.push(callOptions.signal)
        }

        const timeoutMs = callOptions.timeoutMs ?? this.timeoutMs
        let deadline: AbortSignal | undefined
        if (timeoutMs > 0) {
            deadline = timeoutSignal(timeoutMs)
            signals.push(deadline)
        }

        // The shared combinator forwards the aborting source's reason and
        // removes its fallback listeners on cleanup, so a completed call
        // leaves nothing registered on the long-lived lifecycle signal.
        const { signal, cleanup } = combineSignals(...signals)
        try {
            return await this.transport(url, { ...init, headers, signal })
        } catch (error) {
            if (deadline?.aborted === true && callerSignal?.aborted !== true) {
                throw new RuntimeTimeoutError(
                    redactSecret(
                        `The Deployer Runtime API did not answer for ${path.join('.')} within ${String(timeoutMs)}ms.`,
                        token
                    ),
                    timeoutMs
                )
            }
            throw normalizeRuntimeError(error, {
                token,
                timeoutMs,
                timedOut: deadline?.aborted === true,
                procedure: path,
                socketPath: this.socketPath,
                callerSignal,
            })
        } finally {
            cleanup()
        }
    }

    private resolveStreamOptions(
        options: RuntimeStreamOptions | undefined
    ): ResolvedStreamOptions {
        resolveCallOptions(options)
        return {
            signal: options?.signal,
            lastEventId: options?.lastEventId ?? this.resolved.lastEventId,
            onEventId: options?.onEventId,
            maxReconnectAttempts: nonNegative(
                'maxReconnectAttempts',
                options?.maxReconnectAttempts,
                this.resolved.maxReconnectAttempts
            ),
            heartbeatTimeoutMs: nonNegative(
                'heartbeatTimeoutMs',
                options?.heartbeatTimeoutMs,
                this.resolved.heartbeatTimeoutMs
            ),
            maxBufferEvents: positive(
                'maxBufferEvents',
                options?.maxBufferEvents,
                this.resolved.maxBufferEvents
            ),
            maxBufferBytes: positive(
                'maxBufferBytes',
                options?.maxBufferBytes,
                this.resolved.maxBufferBytes
            ),
            backoffBaseMs: nonNegative(
                'backoffBaseMs',
                options?.backoffBaseMs,
                this.resolved.backoffBaseMs
            ),
            backoffMaxMs: nonNegative(
                'backoffMaxMs',
                options?.backoffMaxMs,
                this.resolved.backoffMaxMs
            ),
            idempotencyKey: options?.idempotencyKey,
            subjectId: options?.subjectId,
            traceparent: options?.traceparent,
            ifNoneMatch: options?.ifNoneMatch,
            ifModifiedSince: options?.ifModifiedSince,
            headers: options?.headers,
        }
    }

    private createLogStream(
        input: RuntimeLogStreamInput | undefined,
        streamOptions: RuntimeStreamOptions | undefined
    ): AsyncIterable<RuntimeLogLine> {
        const query = streamQueryOf(input)
        return this.createSseStream<RuntimeLogLine>(
            {
                feature: 'logs',
                procedure: ['logs', 'stream'],
                noun: 'log',
                itemName: 'log line',
                buildUrl: (cursor) => streamUrl(query, cursor),
                initialCursor: (resolved) =>
                    resolved.lastEventId ?? query.after,
                parse: jsonObjectParser,
            },
            streamOptions
        )
    }

    private createLogHistoryStream(
        input: RuntimeLogHistoryStreamQuery | undefined,
        streamOptions: RuntimeStreamOptions | undefined
    ): AsyncIterable<RuntimeLogHistoryLine> {
        const query = input ?? {}
        return this.createSseStream<RuntimeLogHistoryLine>(
            {
                feature: 'logs',
                procedure: ['logs', 'historyStream'],
                noun: 'log history',
                itemName: 'log history line',
                buildUrl: (cursor) => historyStreamUrl(query, cursor),
                initialCursor: (resolved) =>
                    query.after ?? resolved.lastEventId,
                parse: jsonObjectParser,
            },
            streamOptions
        )
    }

    private createProcessLogsStream(
        processId: string,
        input: RuntimeProcessLogsQuery | undefined,
        streamOptions: RuntimeStreamOptions | undefined
    ): AsyncIterable<RuntimeProcessLogLine> {
        const query = input ?? {}
        return this.createSseStream<RuntimeProcessLogLine>(
            {
                feature: 'processes',
                procedure: ['processes', 'logs'],
                noun: 'process log',
                itemName: 'process log line',
                buildUrl: (cursor) =>
                    processLogsStreamUrl(processId, query, cursor),
                initialCursor: (resolved) =>
                    query.after ?? resolved.lastEventId,
                parse: jsonObjectParser,
            },
            streamOptions
        )
    }

    private createLifecycleStream(
        input: RuntimeLifecycleStreamQuery | undefined,
        streamOptions: RuntimeStreamOptions | undefined
    ): AsyncIterable<RuntimeLifecycleEvent> {
        const query = input ?? {}
        return this.createSseStream<RuntimeLifecycleEvent>(
            {
                feature: 'events',
                procedure: ['events', 'lifecycle'],
                noun: 'lifecycle event',
                itemName: 'lifecycle event',
                buildUrl: (cursor) => lifecycleStreamUrl(query, cursor),
                initialCursor: (resolved) =>
                    query.after ?? resolved.lastEventId,
                parse: jsonObjectParser,
            },
            streamOptions
        )
    }

    private createLogTailStream(
        input: RuntimeLogTailQuery | undefined,
        streamOptions: RuntimeStreamOptions | undefined
    ): AsyncIterable<RuntimeLogTailEvent> {
        const query = input ?? {}
        return this.createSseStream<RuntimeLogTailEvent>(
            {
                feature: 'logs',
                procedure: ['logs', 'tail'],
                noun: 'log tail',
                itemName: 'log tail event',
                buildUrl: (cursor) => logTailStreamUrl(query, cursor),
                initialCursor: (resolved) =>
                    resolved.lastEventId ?? query.after,
                parse: jsonObjectParser,
                cursorOf: logTailEventCursor,
            },
            streamOptions
        )
    }

    private createMetricStream(
        input: RuntimeMetricStreamQuery | undefined,
        streamOptions: RuntimeStreamOptions | undefined
    ): AsyncIterable<RuntimeMetricStreamEvent> {
        const query = input ?? {}
        return this.createSseStream<RuntimeMetricStreamEvent>(
            {
                feature: 'metrics',
                procedure: ['metrics', 'stream'],
                noun: 'metric stream',
                itemName: 'metric stream event',
                buildUrl: (cursor) => metricStreamUrl(query, cursor),
                initialCursor: (resolved) =>
                    resolved.lastEventId ?? query.after,
                parse: jsonObjectParser,
                cursorOf: metricStreamEventCursor,
            },
            streamOptions
        )
    }

    private createSseStream<T>(
        spec: SseStreamSpec<T>,
        streamOptions: RuntimeStreamOptions | undefined
    ): AsyncIterable<T> {
        return {
            [Symbol.asyncIterator]: (): AsyncIterableIterator<T> =>
                this.openSseStream(spec, streamOptions),
        }
    }

    private openSseStream<T>(
        spec: SseStreamSpec<T>,
        streamOptions: RuntimeStreamOptions | undefined
    ): AsyncIterableIterator<T> {
        const options = this.resolveStreamOptions(streamOptions)
        let cursor = spec.initialCursor(options)
        let stopped = false
        let done = false
        const isStopped = (): boolean => stopped
        const isDone = (): boolean => done
        let terminalError: RuntimeError | undefined
        const queue: T[] = []
        let queueBytes = 0
        type Waiter = {
            readonly resolve: (value: IteratorResult<T>) => void
            readonly reject: (error: unknown) => void
        }
        const waiters: Waiter[] = []

        const pumpController = new AbortController()
        const removeCallerListener = (): void => {
            options.signal?.removeEventListener('abort', onCallerAbort)
            this.lifecycle.signal.removeEventListener('abort', onLifecycleAbort)
        }
        const onCallerAbort = (): void => {
            pumpController.abort(abortError(spec.noun))
        }
        const onLifecycleAbort = (): void => {
            pumpController.abort(
                new RuntimeAbortError('The RuntimeClient is closed.')
            )
        }

        const rejectWaiters = (error: unknown): void => {
            while (waiters.length > 0) {
                waiters.shift()?.reject(error)
            }
        }
        const resolveWaitersDone = (): void => {
            while (waiters.length > 0) {
                waiters.shift()?.resolve({ value: undefined, done: true })
            }
        }
        const failTerminal = (error: RuntimeError): void => {
            if (terminalError !== undefined || done) return
            terminalError = error
            done = true
            queue.length = 0
            queueBytes = 0
            rejectWaiters(error)
        }
        const finishDone = (): void => {
            if (terminalError !== undefined) return
            done = true
            resolveWaitersDone()
        }
        const stop = (): void => {
            if (stopped) return
            stopped = true
            removeCallerListener()
            pumpController.abort(abortError(spec.noun))
            if (terminalError === undefined) {
                queue.length = 0
                queueBytes = 0
                terminalError = undefined
                done = true
                resolveWaitersDone()
            }
        }
        const deliver = (line: T): void => {
            if (terminalError !== undefined || done) return
            const waiter = waiters.shift()
            if (waiter !== undefined) {
                waiter.resolve({ value: line, done: false })
                return
            }
            const size = Buffer.byteLength(JSON.stringify(line), 'utf8')
            if (
                queue.length >= options.maxBufferEvents ||
                queueBytes + size > options.maxBufferBytes
            ) {
                throw new RuntimeStreamError({
                    message: `The ${spec.noun} stream consumer fell behind (buffer limit ${String(options.maxBufferEvents)} events / ${String(options.maxBufferBytes)} bytes).`,
                    reason: 'slow_consumer',
                    lastEventId: cursor,
                    retryable: false,
                })
            }
            queue.push(line)
            queueBytes += size
        }

        if (options.signal?.aborted === true) {
            terminalError = abortError(spec.noun)
            done = true
        } else if (this.lifecycle.signal.aborted) {
            terminalError = new RuntimeAbortError(
                'The RuntimeClient is closed.'
            )
            done = true
        } else {
            options.signal?.addEventListener('abort', onCallerAbort, {
                once: true,
            })
            this.lifecycle.signal.addEventListener('abort', onLifecycleAbort, {
                once: true,
            })
        }

        const pump = async (): Promise<void> => {
            try {
                if (this.resolved.autoNegotiate) {
                    const info = await this.negotiate({
                        signal: pumpController.signal,
                    })
                    this.assertFeature(spec.feature, info)
                }
                let reconnectCount = 0
                while (!stopped && !done) {
                    try {
                        await this.consumeSseStreamOnce({
                            spec,
                            cursor,
                            options,
                            pumpSignal: pumpController.signal,
                            setCursor: (id) => {
                                cursor = id
                            },
                            deliver,
                        })
                        if (isStopped()) return
                        finishDone()
                        return
                    } catch (error) {
                        if (isStopped() || isDone()) return
                        const normalized = isRuntimeError(error)
                            ? error
                            : normalizeRuntimeError(error, {
                                  token: this.currentToken(),
                                  procedure: spec.procedure,
                                  socketPath: this.socketPath,
                              })
                        if (
                            normalized instanceof RuntimeAbortError ||
                            normalized.kind === 'aborted'
                        ) {
                            failTerminal(normalized)
                            return
                        }
                        if (
                            normalized instanceof RuntimeStreamError &&
                            normalized.reason !== 'heartbeat_timeout'
                        ) {
                            failTerminal(normalized)
                            return
                        }
                        if (normalized instanceof RuntimeProtocolError) {
                            failTerminal(normalized)
                            return
                        }
                        const retryable =
                            normalized instanceof RuntimeStreamError
                                ? normalized.reason === 'heartbeat_timeout' ||
                                  normalized.retryable
                                : isRetryableError(normalized)
                        if (!retryable) {
                            failTerminal(normalized)
                            return
                        }
                        if (reconnectCount >= options.maxReconnectAttempts) {
                            failTerminal(
                                new RuntimeStreamError({
                                    message:
                                        normalized instanceof
                                            RuntimeStreamError &&
                                        normalized.reason ===
                                            'heartbeat_timeout'
                                            ? `The ${spec.noun} stream was silent for ${String(options.heartbeatTimeoutMs)}ms and reconnect attempts are exhausted.`
                                            : `The ${spec.noun} stream disconnected and reconnect attempts are exhausted (${String(options.maxReconnectAttempts)}).`,
                                    reason:
                                        normalized instanceof
                                            RuntimeStreamError &&
                                        normalized.reason ===
                                            'heartbeat_timeout'
                                            ? 'heartbeat_timeout'
                                            : 'reconnect_exhausted',
                                    lastEventId: cursor,
                                    retryable: false,
                                })
                            )
                            return
                        }
                        reconnectCount += 1
                        const cap = Math.min(
                            options.backoffMaxMs,
                            options.backoffBaseMs * 2 ** (reconnectCount - 1)
                        )
                        const delay = Math.max(
                            0,
                            Math.floor(Math.random() * cap)
                        )
                        if (delay > 0) {
                            await sleepAbortable(
                                delay,
                                pumpController.signal,
                                spec.noun
                            )
                        }
                    }
                }
            } catch (error) {
                if (stopped) return
                const normalized = isRuntimeError(error)
                    ? error
                    : normalizeRuntimeError(error, {
                          token: this.currentToken(),
                          procedure: spec.procedure,
                          socketPath: this.socketPath,
                      })
                failTerminal(normalized)
            } finally {
                if (!stopped && terminalError === undefined && done) {
                    // Normal completion already cleaned up.
                }
                removeCallerListener()
            }
        }

        if (terminalError === undefined && !done) void pump()

        const iterator: AsyncIterableIterator<T> = {
            next: () => {
                const line = queue.shift()
                if (line !== undefined) {
                    queueBytes -= Buffer.byteLength(
                        JSON.stringify(line),
                        'utf8'
                    )
                    return Promise.resolve({ value: line, done: false })
                }
                if (terminalError !== undefined) {
                    const error = terminalError
                    terminalError = undefined
                    done = true
                    return Promise.reject(error)
                }
                if (done) {
                    return Promise.resolve({ value: undefined, done: true })
                }
                return new Promise<IteratorResult<T>>((resolve, reject) => {
                    waiters.push({ resolve, reject })
                })
            },
            return: () => {
                stop()
                return Promise.resolve({ value: undefined, done: true })
            },
            throw: (error?: unknown) => {
                stop()
                const reason =
                    error === undefined
                        ? new Error(`The ${spec.noun} stream was cancelled.`)
                        : error
                return Promise.reject(
                    reason instanceof Error
                        ? reason
                        : new Error(
                              typeof reason === 'string'
                                  ? reason
                                  : `The ${spec.noun} stream was cancelled.`
                          )
                )
            },
            [Symbol.asyncIterator]() {
                return this
            },
        }
        return iterator
    }

    private async consumeSseStreamOnce<T>(args: {
        readonly spec: SseStreamSpec<T>
        readonly cursor: string | undefined
        readonly options: ResolvedStreamOptions
        readonly pumpSignal: AbortSignal
        readonly setCursor: (id: string) => void
        readonly deliver: (line: T) => void
    }): Promise<'closed' | 'end'> {
        const spec = args.spec
        const token = this.ensureReady()
        const attempt = new AbortController()
        const onPumpAbort = (): void => {
            attempt.abort(args.pumpSignal.reason)
        }
        if (args.pumpSignal.aborted) {
            throw abortError(spec.noun)
        }
        args.pumpSignal.addEventListener('abort', onPumpAbort, { once: true })

        let heartbeatTimer: ReturnType<typeof setTimeout> | undefined
        let heartbeatFired = false
        const clearHeartbeat = (): void => {
            if (heartbeatTimer !== undefined) {
                clearTimeout(heartbeatTimer)
                heartbeatTimer = undefined
            }
        }
        const resetHeartbeat = (): void => {
            clearHeartbeat()
            if (args.options.heartbeatTimeoutMs <= 0) return
            heartbeatTimer = setTimeout(() => {
                heartbeatFired = true
                attempt.abort(HEARTBEAT_ABORT)
            }, args.options.heartbeatTimeoutMs)
            const maybeUnref = (
                heartbeatTimer as unknown as {
                    readonly unref?: () => void
                }
            ).unref
            maybeUnref?.call(heartbeatTimer)
        }
        const abortReject = new Promise<never>((_resolve, reject) => {
            attempt.signal.addEventListener(
                'abort',
                () => {
                    const reason: unknown = attempt.signal.reason
                    reject(
                        reason instanceof Error
                            ? reason
                            : new Error(`The ${spec.noun} stream was aborted.`)
                    )
                },
                { once: true }
            )
        })
        abortReject.catch(() => undefined)

        let reader: ReadableStreamDefaultReader<Uint8Array> | undefined
        const cleanup = async (): Promise<void> => {
            clearHeartbeat()
            args.pumpSignal.removeEventListener('abort', onPumpAbort)
            if (reader !== undefined) {
                try {
                    await reader.cancel()
                } catch {
                    // The body may already be closed/errored.
                }
                try {
                    reader.releaseLock()
                } catch {
                    // ignore
                }
            }
        }
        const mapAbortOrTransport = (error: unknown): RuntimeError => {
            if (
                args.pumpSignal.aborted ||
                (error instanceof RuntimeAbortError && !heartbeatFired)
            ) {
                return abortError(spec.noun)
            }
            if (heartbeatFired) {
                return new RuntimeStreamError({
                    message: `The ${spec.noun} stream was silent for ${String(args.options.heartbeatTimeoutMs)}ms.`,
                    reason: 'heartbeat_timeout',
                    lastEventId: args.cursor,
                    retryable: true,
                })
            }
            if (isRuntimeError(error)) return error
            return normalizeRuntimeError(error, {
                token: this.currentToken(),
                procedure: spec.procedure,
                socketPath: this.socketPath,
            })
        }

        try {
            const headers = new Headers()
            for (const [name, value] of Object.entries(
                args.options.headers ?? {}
            )) {
                headers.set(name, value)
            }
            headers.set('authorization', `Bearer ${token}`)
            headers.set(
                'x-deployer-runtime-version',
                String(RUNTIME_PROTOCOL_VERSION)
            )
            headers.set('accept', 'text/event-stream')
            if (args.cursor !== undefined && args.cursor !== '') {
                headers.set('last-event-id', args.cursor)
            }
            if (args.options.idempotencyKey !== undefined) {
                headers.set('Idempotency-Key', args.options.idempotencyKey)
            }
            if (args.options.subjectId !== undefined) {
                headers.set('x-deployer-subject-id', args.options.subjectId)
            }
            if (args.options.traceparent !== undefined) {
                headers.set('traceparent', args.options.traceparent)
            }
            if (args.options.ifNoneMatch !== undefined) {
                headers.set(
                    RUNTIME_IF_NONE_MATCH_HEADER,
                    args.options.ifNoneMatch
                )
            }
            if (args.options.ifModifiedSince !== undefined) {
                headers.set(
                    RUNTIME_IF_MODIFIED_SINCE_HEADER,
                    args.options.ifModifiedSince
                )
            }
            resetHeartbeat()
            let response: Response
            try {
                response = await Promise.race([
                    this.transport(
                        `http://deployer${spec.buildUrl(args.cursor)}`,
                        {
                            method: 'GET',
                            headers,
                            signal: attempt.signal,
                        }
                    ),
                    abortReject,
                ])
            } catch (error) {
                throw mapAbortOrTransport(error)
            }
            resetHeartbeat()

            if (response.status < 200 || response.status >= 300) {
                const bodyText = await response.text().catch(() => '')
                const parsed = parseJsonLine(bodyText)
                throw normalizeHttpResponseError({
                    status: response.status,
                    headers: response.headers,
                    body: parsed === undefined ? bodyText : parsed,
                    token,
                    procedure: spec.procedure,
                    socketPath: this.socketPath,
                })
            }
            const body = response.body
            if (body === null) return 'end'

            reader = body.getReader()
            const decoder = new TextDecoder()
            const parser = new SseParser()
            const handleMessages = (
                messages: readonly SseMessage[]
            ): 'closed' | undefined => {
                for (const message of messages) {
                    if (message.event === 'message') {
                        const parsed = parseJsonLine(message.data)
                        const event =
                            parsed === undefined
                                ? undefined
                                : spec.parse(parsed)
                        if (event === undefined) {
                            throw new RuntimeStreamError({
                                message: `The ${spec.noun} stream sent a message frame that is not a JSON ${spec.itemName}.`,
                                reason: 'invalid_frame',
                                lastEventId: args.cursor,
                                retryable: false,
                            })
                        }
                        args.deliver(event)
                        const id = message.id ?? spec.cursorOf?.(event)
                        if (id !== undefined && id !== '') {
                            args.setCursor(id)
                            args.options.onEventId?.(id)
                        }
                        continue
                    }
                    if (message.event === 'close') {
                        return 'closed'
                    }
                    if (message.event === 'error') {
                        const parsed = parseJsonLine(message.data)
                        const record =
                            typeof parsed === 'object' &&
                            parsed !== null &&
                            !Array.isArray(parsed)
                                ? (parsed as Record<string, unknown>)
                                : undefined
                        const reason =
                            typeof record?.reason === 'string'
                                ? record.reason
                                : typeof record?.code === 'string'
                                  ? record.code
                                  : 'stream_error'
                        const messageText =
                            typeof record?.message === 'string'
                                ? record.message
                                : message.data ||
                                  `The ${spec.noun} stream reported an error.`
                        throw new RuntimeStreamError({
                            message: redactSecret(messageText, token),
                            reason,
                            lastEventId: args.cursor,
                            retryable:
                                typeof record?.retryable === 'boolean'
                                    ? record.retryable
                                    : false,
                        })
                    }
                }
                return undefined
            }

            for (;;) {
                let chunk: Awaited<ReturnType<typeof reader.read>>
                try {
                    chunk = await Promise.race([reader.read(), abortReject])
                } catch (error) {
                    throw mapAbortOrTransport(error)
                }
                if (chunk.done) {
                    const tail = parser.end()
                    const outcome = handleMessages(tail)
                    return outcome === 'closed' ? 'closed' : 'end'
                }
                resetHeartbeat()
                const text = decoder.decode(chunk.value, { stream: true })
                const outcome = handleMessages(parser.feed(text))
                if (outcome === 'closed') return 'closed'
            }
        } catch (error) {
            throw mapAbortOrTransport(error)
        } finally {
            await cleanup()
        }
    }
}
