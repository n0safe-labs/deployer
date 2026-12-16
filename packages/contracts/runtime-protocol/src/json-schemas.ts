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
