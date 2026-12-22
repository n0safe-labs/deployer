import z from 'zod/v4'

import * as runtimeContracts from '@deployer/runtime-app-contracts'

import { RUNTIME_PROTOCOL_VERSION } from './constants'
import {
    runtimeErrorBodySchema,
    runtimeErrorPayloadSchema,
    runtimeLogStreamQuerySchema,
    runtimePaginationPageSchema,
} from './errors'

export type JsonSchemaArtifact = {
    readonly name: string
    readonly file: string
    readonly schema: Record<string, unknown>
}

const contractExports = runtimeContracts as unknown as Record<string, unknown>

function contractSchema(name: string): unknown {
    const value = contractExports[name]
    if (value === undefined) {
        throw new Error(
            `@deployer/runtime-app-contracts does not export ${name}`
        )
    }
    return value
}

function logStreamQuerySchema(): unknown {
    // The contract package gains `runtimeLogStreamQuerySchema` with logs.stream;
    // before that lands, the protocol's frozen query fallback is the schema.
    const exported = contractExports.runtimeLogStreamQuerySchema
    return exported ?? runtimeLogStreamQuerySchema
}

function toJsonSchema(
    schema: unknown,
    io: 'input' | 'output' = 'output'
): Record<string, unknown> {
    const result = z.toJSONSchema(schema as z.ZodType, {
        target: 'draft-2020-12',
        io,
        unrepresentable: ({ zodSchema }) =>
            zodSchema._zod.def.type === 'date'
                ? { type: 'string', format: 'date-time' }
                : 'throw',
    }) as Record<string, unknown>
    return result
}

const JSON_SCHEMA_DEFINITIONS = [
    {
        name: 'runtimeInfo',
        file: 'runtimeInfo.json',
        schema: () => contractSchema('runtimeInfoSchema'),
    },
    {
        name: 'runtimeWhoami',
        file: 'runtimeWhoami.json',
        schema: () => contractSchema('runtimeWhoamiSchema'),
    },
    {
        name: 'runtimeService',
        file: 'runtimeService.json',
        schema: () => contractSchema('runtimeServiceSchema'),
    },
    {
        name: 'runtimeLogsPage',
        file: 'runtimeLogsPage.json',
        schema: () => contractSchema('runtimeLogsPageSchema'),
    },
    {
        name: 'runtimeLogLine',
        file: 'runtimeLogLine.json',
        schema: () => contractSchema('runtimeLogLineSchema'),
    },
    {
        name: 'runtimeLogStreamQuery',
        file: 'runtimeLogStreamQuery.json',
        schema: () => logStreamQuerySchema(),
        io: 'input' as const,
    },
    {
        name: 'runtimeLogEmitInput',
        file: 'runtimeLogEmitInput.json',
        schema: () => contractSchema('runtimeLogEmitInputSchema'),
        io: 'input' as const,
    },
    {
        name: 'runtimeLogEmitResult',
        file: 'runtimeLogEmitResult.json',
        schema: () => contractSchema('runtimeLogEmitResultSchema'),
    },
    {
        name: 'runtimeLogHistoryQuery',
        file: 'runtimeLogHistoryQuery.json',
        schema: () => contractSchema('runtimeLogHistoryQuerySchema'),
        io: 'input' as const,
    },
    {
        name: 'runtimeLogHistoryPage',
        file: 'runtimeLogHistoryPage.json',
        schema: () => contractSchema('runtimeLogHistoryPageSchema'),
    },
    {
        name: 'runtimeLogHistoryLine',
        file: 'runtimeLogHistoryLine.json',
        schema: () => contractSchema('runtimeLogHistoryLineSchema'),
    },
    {
        name: 'runtimeLogHistoryStreamQuery',
        file: 'runtimeLogHistoryStreamQuery.json',
        schema: () => contractSchema('runtimeLogHistoryStreamQuerySchema'),
        io: 'input' as const,
    },
    {
        name: 'runtimeLogTailQuery',
        file: 'runtimeLogTailQuery.json',
        schema: () => contractSchema('runtimeLogTailQuerySchema'),
        io: 'input' as const,
    },
    {
        name: 'runtimeLogTailEvent',
        file: 'runtimeLogTailEvent.json',
        schema: () => contractSchema('runtimeLogTailEventSchema'),
    },
    {
        name: 'runtimeLogTailLine',
        file: 'runtimeLogTailLine.json',
        schema: () => contractSchema('runtimeLogTailLineSchema'),
    },
    {
        name: 'runtimeMetricsCatalog',
        file: 'runtimeMetricsCatalog.json',
        schema: () => contractSchema('runtimeMetricsCatalogSchema'),
    },
    {
        name: 'runtimeMetricsSeries',
        file: 'runtimeMetricsSeries.json',
        schema: () => contractSchema('runtimeMetricsSeriesSchema'),
    },
    {
        name: 'runtimeMetricsSeriesQuery',
        file: 'runtimeMetricsSeriesQuery.json',
        schema: () => contractSchema('runtimeMetricsSeriesQuerySchema'),
        io: 'input' as const,
    },
    {
        name: 'runtimeMetricsScrape',
        file: 'runtimeMetricsScrape.json',
        schema: () => contractSchema('runtimeMetricsScrapeSchema'),
    },
    {
        name: 'runtimeMetricEmitInput',
        file: 'runtimeMetricEmitInput.json',
        schema: () => contractSchema('runtimeMetricEmitInputSchema'),
        io: 'input' as const,
    },
    {
        name: 'runtimeMetricEmitResult',
        file: 'runtimeMetricEmitResult.json',
        schema: () => contractSchema('runtimeMetricEmitResultSchema'),
    },
    {
        name: 'runtimeMetricStreamQuery',
        file: 'runtimeMetricStreamQuery.json',
        schema: () => contractSchema('runtimeMetricStreamQuerySchema'),
        io: 'input' as const,
    },
    {
        name: 'runtimeMetricStreamEvent',
        file: 'runtimeMetricStreamEvent.json',
        schema: () => contractSchema('runtimeMetricStreamEventSchema'),
    },
    {
        name: 'runtimeMetricScrapeConfig',
        file: 'runtimeMetricScrapeConfig.json',
        schema: () => contractSchema('runtimeMetricScrapeConfigSchema'),
    },
    {
        name: 'runtimeMetricScrapeConfigSetInput',
        file: 'runtimeMetricScrapeConfigSetInput.json',
        schema: () => contractSchema('runtimeMetricScrapeConfigSetInputSchema'),
        io: 'input' as const,
    },
    {
        name: 'runtimeMetricScrapeConfigDeleteResult',
        file: 'runtimeMetricScrapeConfigDeleteResult.json',
        schema: () =>
            contractSchema('runtimeMetricScrapeConfigDeleteResultSchema'),
    },
    {
        name: 'runtimeMetricCollectors',
        file: 'runtimeMetricCollectors.json',
        schema: () => contractSchema('runtimeMetricCollectorsSchema'),
    },
    {
        name: 'runtimeMetricCollector',
        file: 'runtimeMetricCollector.json',
        schema: () => contractSchema('runtimeMetricCollectorSchema'),
    },
    {
        name: 'runtimeMetricCollectorRunInput',
        file: 'runtimeMetricCollectorRunInput.json',
        schema: () => contractSchema('runtimeMetricCollectorRunInputSchema'),
        io: 'input' as const,
    },
    {
        name: 'runtimeMetricCollectorRunResult',
        file: 'runtimeMetricCollectorRunResult.json',
        schema: () => contractSchema('runtimeMetricCollectorRunResultSchema'),
    },
    {
        name: 'runtimeMetricCollectorParams',
        file: 'runtimeMetricCollectorParams.json',
        schema: () => contractSchema('runtimeMetricCollectorParamsSchema'),
        io: 'input' as const,
    },
    {
        name: 'runtimeUsage',
        file: 'runtimeUsage.json',
        schema: () => contractSchema('runtimeUsageSchema'),
    },
    {
        name: 'runtimeUsageQuery',
        file: 'runtimeUsageQuery.json',
        schema: () => contractSchema('runtimeUsageQuerySchema'),
        io: 'input' as const,
    },
    {
        name: 'runtimeUsageRead',
        file: 'runtimeUsageRead.json',
        schema: () => contractSchema('runtimeUsageReadSchema'),
    },
    {
        name: 'runtimeUsageRecordInput',
        file: 'runtimeUsageRecordInput.json',
        schema: () => contractSchema('runtimeUsageRecordInputSchema'),
        io: 'input' as const,
    },
    {
        name: 'runtimeUsageRecordResult',
        file: 'runtimeUsageRecordResult.json',
        schema: () => contractSchema('runtimeUsageRecordResultSchema'),
    },
    {
        name: 'runtimeHealthHistoryPage',
        file: 'runtimeHealthHistoryPage.json',
        schema: () => contractSchema('runtimeHealthHistoryPageSchema'),
    },
    {
        name: 'runtimeHealthHistoryQuery',
        file: 'runtimeHealthHistoryQuery.json',
        schema: () => contractSchema('runtimeHealthHistoryQuerySchema'),
        io: 'input' as const,
    },
    {
        name: 'runtimeHealthReport',
        file: 'runtimeHealthReport.json',
        schema: () => contractSchema('runtimeHealthReportSchema'),
    },
    {
        name: 'runtimeHealthReportInput',
        file: 'runtimeHealthReportInput.json',
        schema: () => contractSchema('runtimeHealthReportInputSchema'),
        io: 'input' as const,
    },
    {
        name: 'runtimeErrorBody',
        file: 'runtimeErrorBody.json',
        schema: () => runtimeErrorBodySchema,
    },
    {
        name: 'runtimeErrorPayload',
        file: 'runtimeErrorPayload.json',
        schema: () => runtimeErrorPayloadSchema,
    },
    {
        name: 'runtimePaginationPage',
        file: 'runtimePaginationPage.json',
        schema: () => runtimePaginationPageSchema,
    },
    {
        name: 'runtimeDeployment',
        file: 'runtimeDeployment.json',
        schema: () => contractSchema('runtimeDeploymentSchema'),
    },
    {
        name: 'runtimeConfigSnapshot',
        file: 'runtimeConfigSnapshot.json',
        schema: () => contractSchema('runtimeConfigSnapshotSchema'),
    },
    {
        name: 'runtimeConfigWatchEvent',
        file: 'runtimeConfigWatchEvent.json',
        schema: () => contractSchema('runtimeConfigWatchEventSchema'),
    },
    {
        name: 'runtimeConfigWatchQuery',
        file: 'runtimeConfigWatchQuery.json',
        schema: () => contractSchema('runtimeConfigWatchQuerySchema'),
        io: 'input' as const,
    },
    {
        name: 'runtimeConfigHistoryQuery',
        file: 'runtimeConfigHistoryQuery.json',
        schema: () => contractSchema('runtimeConfigHistoryQuerySchema'),
        io: 'input' as const,
    },
    {
        name: 'runtimeConfigHistoryPage',
        file: 'runtimeConfigHistoryPage.json',
        schema: () => contractSchema('runtimeConfigHistoryPageSchema'),
    },
    {
        name: 'runtimeConfigWatchHistoryEvent',
        file: 'runtimeConfigWatchHistoryEvent.json',
        schema: () => contractSchema('runtimeConfigWatchHistoryEventSchema'),
    },
    {
        name: 'runtimeConfigWatchPollQuery',
        file: 'runtimeConfigWatchPollQuery.json',
        schema: () => contractSchema('runtimeConfigWatchPollQuerySchema'),
        io: 'input' as const,
    },
    {
        name: 'runtimeConfigWatchPollResponse',
        file: 'runtimeConfigWatchPollResponse.json',
        schema: () => contractSchema('runtimeConfigWatchPollResponseSchema'),
    },
    {
        name: 'runtimeFlagSnapshot',
        file: 'runtimeFlagSnapshot.json',
        schema: () => contractSchema('runtimeFlagSnapshotSchema'),
    },
    {
        name: 'runtimeFlagEvaluation',
        file: 'runtimeFlagEvaluation.json',
        schema: () => contractSchema('runtimeFlagEvaluationSchema'),
    },
    {
        name: 'runtimeFlagEvaluateInput',
        file: 'runtimeFlagEvaluateInput.json',
        schema: () => contractSchema('runtimeFlagEvaluateInputSchema'),
        io: 'input' as const,
    },
    {
        name: 'runtimeFlagWatchEvent',
        file: 'runtimeFlagWatchEvent.json',
        schema: () => contractSchema('runtimeFlagWatchEventSchema'),
    },
    {
        name: 'runtimeFlagWatchQuery',
        file: 'runtimeFlagWatchQuery.json',
        schema: () => contractSchema('runtimeFlagWatchQuerySchema'),
        io: 'input' as const,
    },
    {
        name: 'runtimeFlagHistoryQuery',
        file: 'runtimeFlagHistoryQuery.json',
        schema: () => contractSchema('runtimeFlagHistoryQuerySchema'),
        io: 'input' as const,
    },
    {
        name: 'runtimeFlagHistoryPage',
        file: 'runtimeFlagHistoryPage.json',
        schema: () => contractSchema('runtimeFlagHistoryPageSchema'),
    },
    {
        name: 'runtimeFlagWatchHistoryEvent',
        file: 'runtimeFlagWatchHistoryEvent.json',
        schema: () => contractSchema('runtimeFlagWatchHistoryEventSchema'),
    },
    {
        name: 'runtimeFlagWatchPollQuery',
        file: 'runtimeFlagWatchPollQuery.json',
        schema: () => contractSchema('runtimeFlagWatchPollQuerySchema'),
        io: 'input' as const,
    },
    {
        name: 'runtimeFlagWatchPollResponse',
        file: 'runtimeFlagWatchPollResponse.json',
        schema: () => contractSchema('runtimeFlagWatchPollResponseSchema'),
    },
    {
        name: 'runtimeFlagEvaluateBatchInput',
        file: 'runtimeFlagEvaluateBatchInput.json',
        schema: () => contractSchema('runtimeFlagEvaluateBatchInputSchema'),
        io: 'input' as const,
    },
    {
        name: 'runtimeFlagEvaluateBatchOutput',
        file: 'runtimeFlagEvaluateBatchOutput.json',
        schema: () => contractSchema('runtimeFlagEvaluateBatchOutputSchema'),
    },
    {
        name: 'runtimeFlagEvaluateBatchResult',
        file: 'runtimeFlagEvaluateBatchResult.json',
        schema: () => contractSchema('runtimeFlagEvaluateBatchResultSchema'),
    },
    {
        name: 'runtimeFlagBatchItemError',
        file: 'runtimeFlagBatchItemError.json',
        schema: () => contractSchema('runtimeFlagBatchItemErrorSchema'),
    },
    {
        name: 'runtimeStorageVolumes',
        file: 'runtimeStorageVolumes.json',
        schema: () => contractSchema('runtimeStorageVolumesSchema'),
    },
    {
        name: 'runtimeStoragePresignInput',
        file: 'runtimeStoragePresignInput.json',
        schema: () => contractSchema('runtimeStoragePresignInputSchema'),
        io: 'input' as const,
    },
    {
        name: 'runtimeStoragePresign',
        file: 'runtimeStoragePresign.json',
        schema: () => contractSchema('runtimeStoragePresignSchema'),
    },
    {
        name: 'runtimeStorageCredentialRedeemInput',
        file: 'runtimeStorageCredentialRedeemInput.json',
        schema: () =>
            contractSchema('runtimeStorageCredentialRedeemInputSchema'),
        io: 'input' as const,
    },
    {
        name: 'runtimeStorageCredentialRedeem',
        file: 'runtimeStorageCredentialRedeem.json',
        schema: () => contractSchema('runtimeStorageCredentialRedeemSchema'),
    },
    {
        name: 'runtimeDatabasesList',
        file: 'runtimeDatabasesList.json',
        schema: () => contractSchema('runtimeDatabasesListSchema'),
    },
    {
        name: 'runtimeDatabaseConnectionHelper',
        file: 'runtimeDatabaseConnectionHelper.json',
        schema: () => contractSchema('runtimeDatabaseConnectionHelperSchema'),
    },
    {
        name: 'runtimeDatabaseRotateInput',
        file: 'runtimeDatabaseRotateInput.json',
        schema: () => contractSchema('runtimeDatabaseRotateInputSchema'),
        io: 'input' as const,
    },
    {
        name: 'runtimeDatabaseRotate',
        file: 'runtimeDatabaseRotate.json',
        schema: () => contractSchema('runtimeDatabaseRotateSchema'),
    },
    {
        name: 'runtimeDatabaseBranch',
        file: 'runtimeDatabaseBranch.json',
        schema: () => contractSchema('runtimeDatabaseBranchSchema'),
    },
    {
        name: 'runtimeDatabaseBranchesList',
        file: 'runtimeDatabaseBranchesList.json',
        schema: () => contractSchema('runtimeDatabaseBranchesListSchema'),
    },
    {
        name: 'runtimeDatabaseBranchCreateInput',
        file: 'runtimeDatabaseBranchCreateInput.json',
        schema: () => contractSchema('runtimeDatabaseBranchCreateInputSchema'),
        io: 'input' as const,
    },
    {
        name: 'runtimeDatabaseBranchDelete',
        file: 'runtimeDatabaseBranchDelete.json',
        schema: () => contractSchema('runtimeDatabaseBranchDeleteSchema'),
    },
    {
        name: 'runtimeSecretsList',
        file: 'runtimeSecretsList.json',
        schema: () => contractSchema('runtimeSecretsListSchema'),
    },
    {
        name: 'runtimeSecretMetadata',
        file: 'runtimeSecretMetadata.json',
        schema: () => contractSchema('runtimeSecretMetadataSchema'),
    },
    {
        name: 'runtimeSecretReadInput',
        file: 'runtimeSecretReadInput.json',
        schema: () => contractSchema('runtimeSecretReadInputSchema'),
        io: 'input' as const,
    },
    {
        name: 'runtimeSecretRead',
        file: 'runtimeSecretRead.json',
        schema: () => contractSchema('runtimeSecretReadSchema'),
    },
    {
        name: 'runtimeSecretRotateInput',
        file: 'runtimeSecretRotateInput.json',
        schema: () => contractSchema('runtimeSecretRotateInputSchema'),
        io: 'input' as const,
    },
    {
        name: 'runtimeSecretRotate',
        file: 'runtimeSecretRotate.json',
        schema: () => contractSchema('runtimeSecretRotateSchema'),
    },
    {
        name: 'runtimeProcess',
        file: 'runtimeProcess.json',
        schema: () => contractSchema('runtimeProcessSchema'),
    },
    {
        name: 'runtimeProcessHealth',
        file: 'runtimeProcessHealth.json',
        schema: () => contractSchema('runtimeProcessHealthSchema'),
    },
    {
        name: 'runtimeProcessPolicy',
        file: 'runtimeProcessPolicy.json',
        schema: () => contractSchema('runtimeProcessPolicySchema'),
    },
    {
        name: 'runtimeProcessPolicyUpdateInput',
        file: 'runtimeProcessPolicyUpdateInput.json',
        schema: () => contractSchema('runtimeProcessPolicyUpdateInputSchema'),
        io: 'input' as const,
    },
    {
        name: 'runtimeProcessSignal',
        file: 'runtimeProcessSignal.json',
        schema: () => contractSchema('runtimeProcessSignalSchema'),
        io: 'input' as const,
    },
    {
        name: 'runtimeProcessList',
        file: 'runtimeProcessList.json',
        schema: () => contractSchema('runtimeProcessListSchema'),
    },
    {
        name: 'runtimeProcessCreateInput',
        file: 'runtimeProcessCreateInput.json',
        schema: () => contractSchema('runtimeProcessCreateInputSchema'),
        io: 'input' as const,
    },
    {
        name: 'runtimeProcessExecInput',
        file: 'runtimeProcessExecInput.json',
        schema: () => contractSchema('runtimeProcessExecInputSchema'),
        io: 'input' as const,
    },
    {
        name: 'runtimeProcessExec',
        file: 'runtimeProcessExec.json',
        schema: () => contractSchema('runtimeProcessExecSchema'),
    },
    {
        name: 'runtimeProcessLogLine',
        file: 'runtimeProcessLogLine.json',
        schema: () => contractSchema('runtimeProcessLogLineSchema'),
    },
    {
        name: 'runtimeProcessLogsQuery',
        file: 'runtimeProcessLogsQuery.json',
        schema: () => contractSchema('runtimeProcessLogsQuerySchema'),
        io: 'input' as const,
    },
    {
        name: 'runtimeProcessTaskInput',
        file: 'runtimeProcessTaskInput.json',
        schema: () => contractSchema('runtimeProcessTaskInputSchema'),
        io: 'input' as const,
    },
    {
        name: 'runtimeProcessTask',
        file: 'runtimeProcessTask.json',
        schema: () => contractSchema('runtimeProcessTaskSchema'),
    },
    {
        name: 'runtimeJob',
        file: 'runtimeJob.json',
        schema: () => contractSchema('runtimeJobSchema'),
    },
    {
        name: 'runtimeJobEnqueueInput',
        file: 'runtimeJobEnqueueInput.json',
        schema: () => contractSchema('runtimeJobEnqueueInputSchema'),
        io: 'input' as const,
    },
    {
        name: 'runtimeJobsListQuery',
        file: 'runtimeJobsListQuery.json',
        schema: () => contractSchema('runtimeJobsListQuerySchema'),
        io: 'input' as const,
    },
    {
        name: 'runtimeJobsList',
        file: 'runtimeJobsList.json',
        schema: () => contractSchema('runtimeJobsListSchema'),
    },
    {
        name: 'runtimeJobAwaitInput',
        file: 'runtimeJobAwaitInput.json',
        schema: () => contractSchema('runtimeJobAwaitInputSchema'),
        io: 'input' as const,
    },
    {
        name: 'runtimeSchedule',
        file: 'runtimeSchedule.json',
        schema: () => contractSchema('runtimeScheduleSchema'),
    },
    {
        name: 'runtimeScheduleCreateInput',
        file: 'runtimeScheduleCreateInput.json',
        schema: () => contractSchema('runtimeScheduleCreateInputSchema'),
        io: 'input' as const,
    },
    {
        name: 'runtimeScheduleUpdateInput',
        file: 'runtimeScheduleUpdateInput.json',
        schema: () => contractSchema('runtimeScheduleUpdateInputSchema'),
        io: 'input' as const,
    },
    {
        name: 'runtimeScheduleActionInput',
        file: 'runtimeScheduleActionInput.json',
        schema: () => contractSchema('runtimeScheduleActionInputSchema'),
        io: 'input' as const,
    },
    {
        name: 'runtimeScheduleList',
        file: 'runtimeScheduleList.json',
        schema: () => contractSchema('runtimeScheduleListSchema'),
    },
    {
        name: 'runtimeScheduleRun',
        file: 'runtimeScheduleRun.json',
        schema: () => contractSchema('runtimeScheduleRunSchema'),
    },
    {
        name: 'runtimeScheduleRunsListQuery',
        file: 'runtimeScheduleRunsListQuery.json',
        schema: () => contractSchema('runtimeScheduleRunsListQuerySchema'),
        io: 'input' as const,
    },
    {
        name: 'runtimeScheduleRunsList',
        file: 'runtimeScheduleRunsList.json',
        schema: () => contractSchema('runtimeScheduleRunsListSchema'),
    },
    {
        name: 'runtimeEventPublishInput',
        file: 'runtimeEventPublishInput.json',
        schema: () => contractSchema('runtimeEventPublishInputSchema'),
        io: 'input' as const,
    },
    {
        name: 'runtimeEventPublish',
        file: 'runtimeEventPublish.json',
        schema: () => contractSchema('runtimeEventPublishSchema'),
    },
    {
        name: 'runtimeLifecycleEvent',
        file: 'runtimeLifecycleEvent.json',
        schema: () => contractSchema('runtimeLifecycleEventSchema'),
    },
    {
        name: 'runtimeLifecycleStreamQuery',
        file: 'runtimeLifecycleStreamQuery.json',
        schema: () => contractSchema('runtimeLifecycleStreamQuerySchema'),
        io: 'input' as const,
    },
    {
        name: 'runtimePeerAssertionMintInput',
        file: 'runtimePeerAssertionMintInput.json',
        schema: () => contractSchema('peerAssertionMintInputSchema'),
        io: 'input' as const,
    },
    {
        name: 'runtimePeerAssertionMintOutput',
        file: 'runtimePeerAssertionMintOutput.json',
        schema: () => contractSchema('peerAssertionMintOutputSchema'),
    },
    {
        name: 'runtimePeerAssertionVerifyInput',
        file: 'runtimePeerAssertionVerifyInput.json',
        schema: () => contractSchema('peerAssertionVerifyInputSchema'),
        io: 'input' as const,
    },
    {
        name: 'runtimePeerAssertionVerifyOutput',
        file: 'runtimePeerAssertionVerifyOutput.json',
        schema: () => contractSchema('peerAssertionVerifyOutputSchema'),
    },
    {
        name: 'runtimeAccessLogQuery',
        file: 'runtimeAccessLogQuery.json',
        schema: () => contractSchema('accessLogQuerySchema'),
        io: 'input' as const,
    },
    {
        name: 'runtimeAccessLogResponse',
        file: 'runtimeAccessLogResponse.json',
        schema: () => contractSchema('accessLogResponseSchema'),
    },
    {
        name: 'runtimeAccessLogSources',
        file: 'runtimeAccessLogSources.json',
        schema: () => contractSchema('accessLogSourcesResponseSchema'),
    },
    {
        name: 'runtimeAccessLogSourceInfo',
        file: 'runtimeAccessLogSourceInfo.json',
        schema: () => contractSchema('accessLogSourceInfoSchema'),
    },
    {
        name: 'runtimeStorageFreeSpaceQuery',
        file: 'runtimeStorageFreeSpaceQuery.json',
        schema: () => contractSchema('runtimeStorageFreeSpaceQuerySchema'),
        io: 'input' as const,
    },
    {
        name: 'runtimeStorageVolumeStat',
        file: 'runtimeStorageVolumeStat.json',
        schema: () => contractSchema('runtimeStorageVolumeStatSchema'),
    },
    {
        name: 'runtimeStorageVolumeStats',
        file: 'runtimeStorageVolumeStats.json',
        schema: () => contractSchema('runtimeStorageVolumeStatsSchema'),
    },
    {
        name: 'runtimeVolumeBackupListQuery',
        file: 'runtimeVolumeBackupListQuery.json',
        schema: () => contractSchema('runtimeVolumeBackupListQuerySchema'),
        io: 'input' as const,
    },
    {
        name: 'runtimeVolumeBackup',
        file: 'runtimeVolumeBackup.json',
        schema: () => contractSchema('runtimeVolumeBackupSchema'),
    },
    {
        name: 'runtimeVolumeBackupRun',
        file: 'runtimeVolumeBackupRun.json',
        schema: () => contractSchema('runtimeVolumeBackupRunSchema'),
    },
    {
        name: 'runtimeVolumeBackupList',
        file: 'runtimeVolumeBackupList.json',
        schema: () => contractSchema('runtimeVolumeBackupListSchema'),
    },
    {
        name: 'runtimeVolumeBackupCreateInput',
        file: 'runtimeVolumeBackupCreateInput.json',
        schema: () => contractSchema('runtimeVolumeBackupCreateInputSchema'),
        io: 'input' as const,
    },
    {
        name: 'runtimeVolumeBackupCreate',
        file: 'runtimeVolumeBackupCreate.json',
        schema: () => contractSchema('runtimeVolumeBackupCreateSchema'),
    },
    {
        name: 'runtimeVolumeBackupRestoreInput',
        file: 'runtimeVolumeBackupRestoreInput.json',
        schema: () => contractSchema('runtimeVolumeBackupRestoreInputSchema'),
        io: 'input' as const,
    },
    {
        name: 'runtimeVolumeBackupRestore',
        file: 'runtimeVolumeBackupRestore.json',
        schema: () => contractSchema('runtimeVolumeBackupRestoreSchema'),
    },
    {
        name: 'runtimeVolumeBackupDrill',
        file: 'runtimeVolumeBackupDrill.json',
        schema: () => contractSchema('runtimeVolumeBackupDrillSchema'),
    },
    {
        name: 'runtimeVolumeBackupDelete',
        file: 'runtimeVolumeBackupDelete.json',
        schema: () => contractSchema('runtimeVolumeBackupDeleteSchema'),
    },
    {
        name: 'runtimeSecretWriteInput',
        file: 'runtimeSecretWriteInput.json',
        schema: () => contractSchema('runtimeSecretWriteInputSchema'),
        io: 'input' as const,
    },
    {
        name: 'runtimeSecretWrite',
        file: 'runtimeSecretWrite.json',
        schema: () => contractSchema('runtimeSecretWriteSchema'),
    },
    {
        name: 'runtimeSecretBindInput',
        file: 'runtimeSecretBindInput.json',
        schema: () => contractSchema('runtimeSecretBindInputSchema'),
        io: 'input' as const,
    },
    {
        name: 'runtimeSecretBinding',
        file: 'runtimeSecretBinding.json',
        schema: () => contractSchema('runtimeSecretBindingSchema'),
    },
    {
        name: 'runtimeSecretBind',
        file: 'runtimeSecretBind.json',
        schema: () => contractSchema('runtimeSecretBindSchema'),
    },
    {
        name: 'runtimeSecretRevokeInput',
        file: 'runtimeSecretRevokeInput.json',
        schema: () => contractSchema('runtimeSecretRevokeInputSchema'),
        io: 'input' as const,
    },
    {
        name: 'runtimeSecretRevoke',
        file: 'runtimeSecretRevoke.json',
        schema: () => contractSchema('runtimeSecretRevokeSchema'),
    },
    {
        name: 'runtimePlatformSecretBinding',
        file: 'runtimePlatformSecretBinding.json',
        schema: () => contractSchema('runtimePlatformSecretBindingSchema'),
    },
    {
        name: 'runtimePlatformSecretBindingsListQuery',
        file: 'runtimePlatformSecretBindingsListQuery.json',
        schema: () =>
            contractSchema('runtimePlatformSecretBindingsListQuerySchema'),
        io: 'input' as const,
    },
    {
        name: 'runtimePlatformSecretBindingsList',
        file: 'runtimePlatformSecretBindingsList.json',
        schema: () => contractSchema('runtimePlatformSecretBindingsListSchema'),
    },
    {
        name: 'runtimeSecretBindingResolveInput',
        file: 'runtimeSecretBindingResolveInput.json',
        schema: () => contractSchema('runtimeSecretBindingResolveInputSchema'),
        io: 'input' as const,
    },
    {
        name: 'runtimeSecretBindingResolve',
        file: 'runtimeSecretBindingResolve.json',
        schema: () => contractSchema('runtimeSecretBindingResolveSchema'),
    },
    {
        name: 'runtimeStepUpIssueInput',
        file: 'runtimeStepUpIssueInput.json',
        schema: () => contractSchema('runtimeStepUpIssueInputSchema'),
        io: 'input' as const,
    },
    {
        name: 'runtimeStepUpProof',
        file: 'runtimeStepUpProof.json',
        schema: () => contractSchema('runtimeStepUpProofSchema'),
    },
    {
        name: 'runtimeDatabaseCredentialLease',
        file: 'runtimeDatabaseCredentialLease.json',
        schema: () => contractSchema('runtimeDatabaseCredentialLeaseSchema'),
    },
    {
        name: 'runtimeDatabaseCredentialLeaseInput',
        file: 'runtimeDatabaseCredentialLeaseInput.json',
        schema: () =>
            contractSchema('runtimeDatabaseCredentialLeaseInputSchema'),
        io: 'input' as const,
    },
    {
        name: 'runtimeDatabaseCredentialsListQuery',
        file: 'runtimeDatabaseCredentialsListQuery.json',
        schema: () =>
            contractSchema('runtimeDatabaseCredentialsListQuerySchema'),
        io: 'input' as const,
    },
    {
        name: 'runtimeDatabaseCredentialsList',
        file: 'runtimeDatabaseCredentialsList.json',
        schema: () => contractSchema('runtimeDatabaseCredentialsListSchema'),
    },
    {
        name: 'runtimeDatabaseCredentialRedeemInput',
        file: 'runtimeDatabaseCredentialRedeemInput.json',
        schema: () =>
            contractSchema('runtimeDatabaseCredentialRedeemInputSchema'),
        io: 'input' as const,
    },
    {
        name: 'runtimeDatabaseCredentialRedeem',
        file: 'runtimeDatabaseCredentialRedeem.json',
        schema: () => contractSchema('runtimeDatabaseCredentialRedeemSchema'),
    },
    {
        name: 'runtimeDatabaseCredentialRevokeInput',
        file: 'runtimeDatabaseCredentialRevokeInput.json',
        schema: () =>
            contractSchema('runtimeDatabaseCredentialRevokeInputSchema'),
        io: 'input' as const,
    },
    {
        name: 'runtimeDatabaseCredentialRevoke',
        file: 'runtimeDatabaseCredentialRevoke.json',
        schema: () => contractSchema('runtimeDatabaseCredentialRevokeSchema'),
    },
    {
        name: 'runtimeDatabaseConnectionDeliveryQuery',
        file: 'runtimeDatabaseConnectionDeliveryQuery.json',
        schema: () =>
            contractSchema('runtimeDatabaseConnectionDeliveryQuerySchema'),
        io: 'input' as const,
    },
    {
        name: 'runtimeDatabaseConnectionDelivery',
        file: 'runtimeDatabaseConnectionDelivery.json',
        schema: () => contractSchema('runtimeDatabaseConnectionDeliverySchema'),
    },
    {
        name: 'runtimeVolumeSnapshotOperation',
        file: 'runtimeVolumeSnapshotOperation.json',
        schema: () => contractSchema('runtimeVolumeSnapshotOperationSchema'),
    },
    {
        name: 'runtimeVolumeSnapshotOperationEnvelope',
        file: 'runtimeVolumeSnapshotOperationEnvelope.json',
        schema: () =>
            contractSchema('runtimeVolumeSnapshotOperationEnvelopeSchema'),
    },
    {
        name: 'runtimeVolumeSnapshotDelete',
        file: 'runtimeVolumeSnapshotDelete.json',
        schema: () => contractSchema('runtimeVolumeSnapshotDeleteSchema'),
    },
    {
        name: 'runtimeVolumeSnapshotsListQuery',
        file: 'runtimeVolumeSnapshotsListQuery.json',
        schema: () => contractSchema('runtimeVolumeSnapshotsListQuerySchema'),
        io: 'input' as const,
    },
    {
        name: 'runtimeVolumeSnapshotsList',
        file: 'runtimeVolumeSnapshotsList.json',
        schema: () => contractSchema('runtimeVolumeSnapshotsListSchema'),
    },
    {
        name: 'runtimeVolumeSnapshotBackupInput',
        file: 'runtimeVolumeSnapshotBackupInput.json',
        schema: () => contractSchema('runtimeVolumeSnapshotBackupInputSchema'),
        io: 'input' as const,
    },
    {
        name: 'runtimeVolumeSnapshotRestoreInput',
        file: 'runtimeVolumeSnapshotRestoreInput.json',
        schema: () => contractSchema('runtimeVolumeSnapshotRestoreInputSchema'),
        io: 'input' as const,
    },
    {
        name: 'runtimeGatewayTokenExchangeInput',
        file: 'runtimeGatewayTokenExchangeInput.json',
        schema: () => contractSchema('runtimeGatewayTokenExchangeInputSchema'),
        io: 'input' as const,
    },
    {
        name: 'runtimeGatewayTokenExchange',
        file: 'runtimeGatewayTokenExchange.json',
        schema: () => contractSchema('runtimeGatewayTokenExchangeSchema'),
    },
    {
        name: 'runtimeGatewaySession',
        file: 'runtimeGatewaySession.json',
        schema: () => contractSchema('runtimeGatewaySessionSchema'),
    },
    {
        name: 'runtimeGatewayRevokeInput',
        file: 'runtimeGatewayRevokeInput.json',
        schema: () => contractSchema('runtimeGatewayRevokeInputSchema'),
        io: 'input' as const,
    },
    {
        name: 'runtimeGatewayRevoke',
        file: 'runtimeGatewayRevoke.json',
        schema: () => contractSchema('runtimeGatewayRevokeSchema'),
    },
    {
        name: 'runtimeAppUrls',
        file: 'runtimeAppUrls.json',
        schema: () => contractSchema('runtimeAppUrlsSchema'),
    },
    {
        name: 'runtimeAppHostnameAddInput',
        file: 'runtimeAppHostnameAddInput.json',
        schema: () => contractSchema('runtimeAppHostnameAddInputSchema'),
        io: 'input' as const,
    },
    {
        name: 'runtimeAppHostnameAdd',
        file: 'runtimeAppHostnameAdd.json',
        schema: () => contractSchema('runtimeAppHostnameAddSchema'),
    },
    {
        name: 'runtimeAppHostnameVerify',
        file: 'runtimeAppHostnameVerify.json',
        schema: () => contractSchema('runtimeAppHostnameVerifySchema'),
    },
    {
        name: 'runtimeAppHostnameRemove',
        file: 'runtimeAppHostnameRemove.json',
        schema: () => contractSchema('runtimeAppHostnameRemoveSchema'),
    },
    {
        name: 'runtimeAppPortPublication',
        file: 'runtimeAppPortPublication.json',
        schema: () => contractSchema('runtimeAppPortPublicationSchema'),
    },
    {
        name: 'runtimeAppPortsList',
        file: 'runtimeAppPortsList.json',
        schema: () => contractSchema('runtimeAppPortsListSchema'),
    },
    {
        name: 'runtimeAppPortAllocateInput',
        file: 'runtimeAppPortAllocateInput.json',
        schema: () => contractSchema('runtimeAppPortAllocateInputSchema'),
        io: 'input' as const,
    },
    {
        name: 'runtimeAppPortExposeInput',
        file: 'runtimeAppPortExposeInput.json',
        schema: () => contractSchema('runtimeAppPortExposeInputSchema'),
        io: 'input' as const,
    },
    {
        name: 'runtimeWebhookEndpointCreateInput',
        file: 'runtimeWebhookEndpointCreateInput.json',
        schema: () => contractSchema('runtimeWebhookEndpointCreateInputSchema'),
        io: 'input' as const,
    },
    {
        name: 'runtimeWebhookEndpointCreate',
        file: 'runtimeWebhookEndpointCreate.json',
        schema: () => contractSchema('runtimeWebhookEndpointCreateSchema'),
    },
    {
        name: 'runtimeWebhookEndpointRotateSecretInput',
        file: 'runtimeWebhookEndpointRotateSecretInput.json',
        schema: () =>
            contractSchema('runtimeWebhookEndpointRotateSecretInputSchema'),
        io: 'input' as const,
    },
    {
        name: 'runtimeWebhookEndpointRotateSecret',
        file: 'runtimeWebhookEndpointRotateSecret.json',
        schema: () =>
            contractSchema('runtimeWebhookEndpointRotateSecretSchema'),
    },
    {
        name: 'runtimeWebhookEndpointDelete',
        file: 'runtimeWebhookEndpointDelete.json',
        schema: () => contractSchema('runtimeWebhookEndpointDeleteSchema'),
    },
    {
        name: 'runtimeWebhookEndpointsList',
        file: 'runtimeWebhookEndpointsList.json',
        schema: () => contractSchema('runtimeWebhookEndpointsListSchema'),
    },
    {
        name: 'runtimeWebhookInboundDeliveriesQuery',
        file: 'runtimeWebhookInboundDeliveriesQuery.json',
        schema: () =>
            contractSchema('runtimeWebhookInboundDeliveriesQuerySchema'),
        io: 'input' as const,
    },
    {
        name: 'runtimeWebhookInboundDeliveries',
        file: 'runtimeWebhookInboundDeliveries.json',
        schema: () => contractSchema('runtimeWebhookInboundDeliveriesSchema'),
    },
    {
        name: 'runtimeWebhookSubscriptionCreateInput',
        file: 'runtimeWebhookSubscriptionCreateInput.json',
        schema: () =>
            contractSchema('runtimeWebhookSubscriptionCreateInputSchema'),
        io: 'input' as const,
    },
    {
        name: 'runtimeWebhookSubscriptionCreate',
        file: 'runtimeWebhookSubscriptionCreate.json',
        schema: () => contractSchema('runtimeWebhookSubscriptionCreateSchema'),
    },
    {
        name: 'runtimeWebhookSubscriptionDelete',
        file: 'runtimeWebhookSubscriptionDelete.json',
        schema: () => contractSchema('runtimeWebhookSubscriptionDeleteSchema'),
    },
    {
        name: 'runtimeWebhookSubscriptionsList',
        file: 'runtimeWebhookSubscriptionsList.json',
        schema: () => contractSchema('runtimeWebhookSubscriptionsListSchema'),
    },
    {
        name: 'runtimeWebhookOutboundDeliveriesQuery',
        file: 'runtimeWebhookOutboundDeliveriesQuery.json',
        schema: () =>
            contractSchema('runtimeWebhookOutboundDeliveriesQuerySchema'),
        io: 'input' as const,
    },
    {
        name: 'runtimeWebhookOutboundDeliveries',
        file: 'runtimeWebhookOutboundDeliveries.json',
        schema: () => contractSchema('runtimeWebhookOutboundDeliveriesSchema'),
    },
    {
        name: 'runtimeCdnPurgeCreateInput',
        file: 'runtimeCdnPurgeCreateInput.json',
        schema: () => contractSchema('runtimeCdnPurgeCreateInputSchema'),
        io: 'input' as const,
    },
    {
        name: 'runtimeCdnPurgeCreate',
        file: 'runtimeCdnPurgeCreate.json',
        schema: () => contractSchema('runtimeCdnPurgeCreateSchema'),
    },
    {
        name: 'runtimeCdnPurgeListQuery',
        file: 'runtimeCdnPurgeListQuery.json',
        schema: () => contractSchema('runtimeCdnPurgeListQuerySchema'),
        io: 'input' as const,
    },
    {
        name: 'runtimeCdnPurgeList',
        file: 'runtimeCdnPurgeList.json',
        schema: () => contractSchema('runtimeCdnPurgeListSchema'),
    },
    {
        name: 'runtimeCdnPurgeRequest',
        file: 'runtimeCdnPurgeRequest.json',
        schema: () => contractSchema('runtimeCdnPurgeRequestSchema'),
    },
    {
        name: 'runtimeSidecarCreateInput',
        file: 'runtimeSidecarCreateInput.json',
        schema: () => contractSchema('runtimeSidecarCreateInputSchema'),
        io: 'input' as const,
    },
    {
        name: 'runtimeSidecar',
        file: 'runtimeSidecar.json',
        schema: () => contractSchema('runtimeSidecarSchema'),
    },
    {
        name: 'runtimeSidecarsList',
        file: 'runtimeSidecarsList.json',
        schema: () => contractSchema('runtimeSidecarsListSchema'),
    },
    {
        name: 'runtimeSidecarLogsQuery',
        file: 'runtimeSidecarLogsQuery.json',
        schema: () => contractSchema('runtimeSidecarLogsQuerySchema'),
        io: 'input' as const,
    },
    {
        name: 'runtimeSidecarLogs',
        file: 'runtimeSidecarLogs.json',
        schema: () => contractSchema('runtimeSidecarLogsSchema'),
    },
    {
        name: 'runtimeSidecarRemove',
        file: 'runtimeSidecarRemove.json',
        schema: () => contractSchema('runtimeSidecarRemoveSchema'),
    },
] as const

export const JSON_SCHEMA_NAMES = JSON_SCHEMA_DEFINITIONS.map(
    (definition) => definition.name
)

export type RuntimeJsonSchemaName =
    (typeof JSON_SCHEMA_DEFINITIONS)[number]['name']

/** Generate every protocol JSON Schema (draft 2020-12) from its Zod source. */
export function generateJsonSchemaArtifacts(): JsonSchemaArtifact[] {
    return JSON_SCHEMA_DEFINITIONS.map((definition) => ({
        name: definition.name,
        file: definition.file,
        schema: toJsonSchema(
            definition.schema(),
            'io' in definition ? definition.io : 'output'
        ),
    }))
}

/** The manifest written to `protocol/schema/manifest.json`. */
export function generateJsonSchemaManifest(): {
    protocolVersion: number
    schemas: { name: string; file: string }[]
} {
    return {
        protocolVersion: RUNTIME_PROTOCOL_VERSION,
        schemas: JSON_SCHEMA_DEFINITIONS.map(({ name, file }) => ({
            name,
            file,
        })),
    }
}
