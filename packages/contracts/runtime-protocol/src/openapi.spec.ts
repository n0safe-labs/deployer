import { describe, expect, it } from 'vitest'

import { generateArtifacts } from './artifacts'
import { RUNTIME_ERROR_CODES, RUNTIME_PROTOCOL_VERSION } from './constants'
import {
    generateJsonSchemaArtifacts,
    generateJsonSchemaManifest,
} from './json-schemas'
import { generateOpenApiDocument } from './openapi'

const REQUIRED_SCHEMAS = [
    'runtimeInfo',
    'runtimeWhoami',
    'runtimeService',
    'runtimeLogsPage',
    'runtimeLogLine',
    'runtimeLogStreamQuery',
    'runtimeLogEmitInput',
    'runtimeLogEmitResult',
    'runtimeLogHistoryQuery',
    'runtimeLogHistoryPage',
    'runtimeLogHistoryLine',
    'runtimeLogHistoryStreamQuery',
    'runtimeLogTailQuery',
    'runtimeLogTailEvent',
    'runtimeLogTailLine',
    'runtimeMetricsCatalog',
    'runtimeMetricsSeries',
    'runtimeMetricsSeriesQuery',
    'runtimeMetricsScrape',
    'runtimeMetricEmitInput',
    'runtimeMetricEmitResult',
    'runtimeMetricStreamQuery',
    'runtimeMetricStreamEvent',
    'runtimeMetricScrapeConfig',
    'runtimeMetricScrapeConfigSetInput',
    'runtimeMetricScrapeConfigDeleteResult',
    'runtimeMetricCollectors',
    'runtimeMetricCollector',
    'runtimeMetricCollectorRunInput',
    'runtimeMetricCollectorRunResult',
    'runtimeMetricCollectorParams',
    'runtimeUsage',
    'runtimeUsageQuery',
    'runtimeUsageRead',
    'runtimeUsageRecordInput',
    'runtimeUsageRecordResult',
    'runtimeHealthHistoryPage',
    'runtimeHealthHistoryQuery',
    'runtimeHealthReport',
    'runtimeHealthReportInput',
    'runtimeErrorBody',
    'runtimeErrorPayload',
    'runtimePaginationPage',
    'runtimeDeployment',
    'runtimeConfigSnapshot',
    'runtimeConfigWatchEvent',
    'runtimeConfigWatchQuery',
    'runtimeConfigHistoryQuery',
    'runtimeConfigHistoryPage',
    'runtimeConfigWatchHistoryEvent',
    'runtimeConfigWatchPollQuery',
    'runtimeConfigWatchPollResponse',
    'runtimeFlagSnapshot',
    'runtimeFlagEvaluation',
    'runtimeFlagEvaluateInput',
    'runtimeFlagWatchEvent',
    'runtimeFlagWatchQuery',
    'runtimeFlagHistoryQuery',
    'runtimeFlagHistoryPage',
    'runtimeFlagWatchHistoryEvent',
    'runtimeFlagWatchPollQuery',
    'runtimeFlagWatchPollResponse',
    'runtimeFlagEvaluateBatchInput',
    'runtimeFlagEvaluateBatchOutput',
    'runtimeFlagEvaluateBatchResult',
    'runtimeFlagBatchItemError',
    'runtimeStorageVolumes',
    'runtimeStoragePresignInput',
    'runtimeStoragePresign',
    'runtimeStorageCredentialRedeemInput',
    'runtimeStorageCredentialRedeem',
    'runtimeDatabasesList',
    'runtimeDatabaseConnectionHelper',
    'runtimeDatabaseRotateInput',
    'runtimeDatabaseRotate',
    'runtimeDatabaseBranch',
    'runtimeDatabaseBranchesList',
    'runtimeDatabaseBranchCreateInput',
    'runtimeDatabaseBranchDelete',
    'runtimeSecretsList',
    'runtimeSecretMetadata',
    'runtimeSecretReadInput',
    'runtimeSecretRead',
    'runtimeSecretRotateInput',
    'runtimeSecretRotate',
    'runtimeProcess',
    'runtimeProcessHealth',
    'runtimeProcessPolicy',
    'runtimeProcessPolicyUpdateInput',
    'runtimeProcessSignal',
    'runtimeProcessList',
    'runtimeProcessCreateInput',
    'runtimeProcessExecInput',
    'runtimeProcessExec',
    'runtimeProcessLogLine',
    'runtimeProcessLogsQuery',
    'runtimeProcessTaskInput',
    'runtimeProcessTask',
    'runtimeJob',
    'runtimeJobEnqueueInput',
    'runtimeJobsListQuery',
    'runtimeJobsList',
    'runtimeJobAwaitInput',
    'runtimeSchedule',
    'runtimeScheduleCreateInput',
    'runtimeScheduleUpdateInput',
    'runtimeScheduleActionInput',
    'runtimeScheduleList',
    'runtimeScheduleRun',
    'runtimeScheduleRunsListQuery',
    'runtimeScheduleRunsList',
    'runtimeEventPublishInput',
    'runtimeEventPublish',
    'runtimeLifecycleEvent',
    'runtimeLifecycleStreamQuery',
    'runtimePeerAssertionMintInput',
    'runtimePeerAssertionMintOutput',
    'runtimePeerAssertionVerifyInput',
    'runtimePeerAssertionVerifyOutput',
    'runtimeAccessLogQuery',
    'runtimeAccessLogResponse',
    'runtimeAccessLogSources',
    'runtimeAccessLogSourceInfo',
    'runtimeStorageFreeSpaceQuery',
    'runtimeStorageVolumeStat',
    'runtimeStorageVolumeStats',
    'runtimeVolumeBackupListQuery',
    'runtimeVolumeBackup',
    'runtimeVolumeBackupRun',
    'runtimeVolumeBackupList',
    'runtimeVolumeBackupCreateInput',
    'runtimeVolumeBackupCreate',
    'runtimeVolumeBackupRestoreInput',
    'runtimeVolumeBackupRestore',
    'runtimeVolumeBackupDrill',
    'runtimeVolumeBackupDelete',
    'runtimeSecretWriteInput',
    'runtimeSecretWrite',
    'runtimeSecretBindInput',
    'runtimeSecretBinding',
    'runtimeSecretBind',
    'runtimeSecretRevokeInput',
    'runtimeSecretRevoke',
    'runtimePlatformSecretBinding',
    'runtimePlatformSecretBindingsListQuery',
    'runtimePlatformSecretBindingsList',
    'runtimeSecretBindingResolveInput',
    'runtimeSecretBindingResolve',
    'runtimeStepUpIssueInput',
    'runtimeStepUpProof',
    'runtimeDatabaseCredentialLease',
    'runtimeDatabaseCredentialLeaseInput',
    'runtimeDatabaseCredentialsListQuery',
    'runtimeDatabaseCredentialsList',
    'runtimeDatabaseCredentialRedeemInput',
    'runtimeDatabaseCredentialRedeem',
    'runtimeDatabaseCredentialRevokeInput',
    'runtimeDatabaseCredentialRevoke',
    'runtimeDatabaseConnectionDeliveryQuery',
    'runtimeDatabaseConnectionDelivery',
    'runtimeVolumeSnapshotOperation',
    'runtimeVolumeSnapshotOperationEnvelope',
    'runtimeVolumeSnapshotDelete',
    'runtimeVolumeSnapshotsListQuery',
    'runtimeVolumeSnapshotsList',
    'runtimeVolumeSnapshotBackupInput',
    'runtimeVolumeSnapshotRestoreInput',
    'runtimeGatewayTokenExchangeInput',
    'runtimeGatewayTokenExchange',
    'runtimeGatewaySession',
    'runtimeGatewayRevokeInput',
    'runtimeGatewayRevoke',
    'runtimeAppUrls',
    'runtimeAppHostnameAddInput',
    'runtimeAppHostnameAdd',
    'runtimeAppHostnameVerify',
    'runtimeAppHostnameRemove',
    'runtimeAppPortPublication',
    'runtimeAppPortsList',
    'runtimeAppPortAllocateInput',
    'runtimeAppPortExposeInput',
    'runtimeWebhookEndpointCreateInput',
    'runtimeWebhookEndpointCreate',
    'runtimeWebhookEndpointRotateSecretInput',
    'runtimeWebhookEndpointRotateSecret',
    'runtimeWebhookEndpointDelete',
    'runtimeWebhookEndpointsList',
    'runtimeWebhookInboundDeliveriesQuery',
    'runtimeWebhookInboundDeliveries',
    'runtimeWebhookSubscriptionCreateInput',
    'runtimeWebhookSubscriptionCreate',
    'runtimeWebhookSubscriptionDelete',
    'runtimeWebhookSubscriptionsList',
    'runtimeWebhookOutboundDeliveriesQuery',
    'runtimeWebhookOutboundDeliveries',
    'runtimeCdnPurgeCreateInput',
    'runtimeCdnPurgeCreate',
    'runtimeCdnPurgeListQuery',
    'runtimeCdnPurgeList',
    'runtimeCdnPurgeRequest',
    'runtimeSidecarCreateInput',
    'runtimeSidecar',
    'runtimeSidecarsList',
    'runtimeSidecarLogsQuery',
    'runtimeSidecarLogs',
    'runtimeSidecarRemove',
]

const ROOT = new URL('../../../../', import.meta.url)

describe('runtime OpenAPI document', () => {
    it('is OpenAPI 3.1.0 with protocol metadata, server, security and bearer scheme', async () => {
        const doc = (await generateOpenApiDocument()) as Record<string, any>
        expect(doc.openapi).toBe('3.1.0')
        expect(doc.info.version).toBe('1.0.0')
        expect(doc.info['x-deployer-runtime-protocol']).toBe(1)
        expect(doc['x-deployer-runtime-protocol']).toBe(
            RUNTIME_PROTOCOL_VERSION
        )
        expect(doc.servers).toEqual([{ url: 'http://deployer' }])
        expect(doc.security).toEqual([{ bearerAuth: [] }])
        expect(doc.components.securitySchemes.bearerAuth).toMatchObject({
            type: 'http',
            scheme: 'bearer',
        })
    })

    it('mounts every procedure under /api/v1/...', async () => {
        const doc = (await generateOpenApiDocument()) as Record<string, any>
        const paths = Object.keys(doc.paths)
        expect(paths.length).toBeGreaterThanOrEqual(6)
        expect(paths.every((path) => path.startsWith('/api/v1/'))).toBe(true)
        expect(paths).toEqual(
            expect.arrayContaining([
                '/api/v1/meta',
                '/api/v1/meta/whoami',
                '/api/v1/meta/deployment',
                '/api/v1/discovery/services',
                '/api/v1/discovery/services/{name}',
                '/api/v1/discovery/services/{name}/wait',
                '/api/v1/logs',
                '/api/v1/logs/stream',
                '/api/v1/logs/emit',
                '/api/v1/logs/history',
                '/api/v1/logs/history/stream',
                '/api/v1/logs/tail',
                '/api/v1/metrics',
                '/api/v1/metrics/series',
                '/api/v1/metrics/scrape',
                '/api/v1/metrics/emit',
                '/api/v1/metrics/stream',
                '/api/v1/metrics/scrape-config',
                '/api/v1/metrics/collectors',
                '/api/v1/metrics/collectors/{collectorId}/run',
                '/api/v1/usage',
                '/api/v1/health',
                '/api/v1/health/report',
                '/api/v1/config',
                '/api/v1/config/watch',
                '/api/v1/config/history',
                '/api/v1/config/watch/poll',
                '/api/v1/flags',
                '/api/v1/flags/evaluate',
                '/api/v1/flags/watch',
                '/api/v1/flags/history',
                '/api/v1/flags/watch/poll',
                '/api/v1/flags/evaluate-batch',
                '/api/v1/processes',
                '/api/v1/processes/{processId}',
                '/api/v1/processes/{processId}/stop',
                '/api/v1/processes/{processId}/restart',
                '/api/v1/processes/policy',
                '/api/v1/processes/{processId}/start',
                '/api/v1/processes/{processId}/signal',
                '/api/v1/processes/{processId}/logs',
                '/api/v1/processes/exec',
                '/api/v1/processes/tasks',
                '/api/v1/processes/tasks/{taskId}',
                '/api/v1/jobs',
                '/api/v1/jobs/{jobId}',
                '/api/v1/jobs/{jobId}/await',
                '/api/v1/schedules',
                '/api/v1/schedules/{scheduleId}',
                '/api/v1/schedules/{scheduleId}/update',
                '/api/v1/schedules/{scheduleId}/pause',
                '/api/v1/schedules/{scheduleId}/resume',
                '/api/v1/schedules/{scheduleId}/run-now',
                '/api/v1/schedules/{scheduleId}/runs',
                '/api/v1/schedules/{scheduleId}/runs/{runId}',
                '/api/v1/events',
                '/api/v1/events/lifecycle',
                '/api/v1/auth/peer-assertion',
                '/api/v1/auth/peer/verify',
                '/api/v1/access-log',
                '/api/v1/access-log/sources',
            ])
        )
    })

    it('keeps the static processes policy route distinct from the parameterized process route', async () => {
        const doc = (await generateOpenApiDocument()) as Record<string, any>
        expect(doc.paths['/api/v1/processes/policy'].get.operationId).toBe(
            'processes.policy.get'
        )
        expect(doc.paths['/api/v1/processes/policy'].post.operationId).toBe(
            'processes.policy.update'
        )
        expect(doc.paths['/api/v1/processes/{processId}'].get.operationId).toBe(
            'processes.get'
        )
        expect(
            doc.paths['/api/v1/processes/{processId}/start'].post.operationId
        ).toBe('processes.start')
        expect(
            doc.paths['/api/v1/processes/{processId}/signal'].post.operationId
        ).toBe('processes.signal')
    })

    it('requires the version header and common response headers on every operation', async () => {
        const doc = (await generateOpenApiDocument()) as Record<string, any>
        for (const pathItem of Object.values(
            doc.paths as Record<string, Record<string, unknown>>
        )) {
            for (const operation of Object.values(pathItem) as Record<
                string,
                any
            >[]) {
                const params = operation.parameters as Record<string, any>[]
                const versionParam = params.find(
                    (param) =>
                        param.name === 'X-Deployer-Runtime-Version' ||
                        param.$ref === '#/components/parameters/RuntimeVersion'
                )
                expect(versionParam).toBeDefined()
                const versionComponent =
                    doc.components.parameters.RuntimeVersion
                expect(versionComponent).toMatchObject({
                    name: 'X-Deployer-Runtime-Version',
                    in: 'header',
                    required: true,
                })
                const success = Object.entries(
                    operation.responses as Record<string, any>
                ).filter(([status]) => status.startsWith('2'))
                expect(success.length).toBeGreaterThan(0)
                for (const [, response] of success) {
                    expect(response.headers).toHaveProperty('X-Request-Id')
                    expect(response.headers).toHaveProperty(
                        'X-Deployer-Runtime-Version'
                    )
                }
                for (const status of [
                    '400',
                    '401',
                    '403',
                    '404',
                    '408',
                    '409',
                    '412',
                    '413',
                    '426',
                    '429',
                    '500',
                    '503',
                    '504',
                ]) {
                    expect(operation.responses).toHaveProperty(status)
                }
            }
        }
    })

    it('documents the 426 version error body and min/max headers', async () => {
        const doc = (await generateOpenApiDocument()) as Record<string, any>
        const mismatch = doc.components.responses.VersionMismatch
        expect(mismatch.headers).toHaveProperty(
            'X-Deployer-Runtime-Version-Min'
        )
        expect(mismatch.headers).toHaveProperty(
            'X-Deployer-Runtime-Version-Max'
        )
        expect(mismatch.content['application/json'].schema.$ref).toBe(
            '#/components/schemas/RuntimeVersionMismatchError'
        )
        const schema = doc.components.schemas.RuntimeVersionMismatchError
        const codeSchema =
            schema.properties.code.const ?? schema.properties.code.enum?.[0]
        expect(codeSchema).toBe('FAILED_PRECONDITION')
        expect(schema.required).toEqual(
            expect.arrayContaining([
                'code',
                'message',
                'requestId',
                'minVersion',
                'maxVersion',
            ])
        )
        expect(schema.properties.minVersion).toBeDefined()
        expect(schema.properties.maxVersion).toBeDefined()
    })

    it('declares all 11 taxonomy codes and envelope fields in RuntimeErrorBody', async () => {
        const doc = (await generateOpenApiDocument()) as Record<string, any>
        const errorSchema = doc.components.schemas.RuntimeErrorBody
        expect([...errorSchema.properties.code.enum].sort()).toEqual(
            [...RUNTIME_ERROR_CODES].sort()
        )
        expect(errorSchema.required).toEqual(
            expect.arrayContaining(['code', 'message'])
        )
        for (const field of [
            'requestId',
            'reason',
            'retryable',
            'retryAfterMs',
            'minVersion',
            'maxVersion',
            'details',
            'data',
        ]) {
            expect(errorSchema.properties).toHaveProperty(field)
        }
        expect(doc.components.schemas.RuntimeErrorPayload).toBeDefined()
    })

    it('documents logs.stream with a text/event-stream response schema and query fields', async () => {
        const doc = (await generateOpenApiDocument()) as Record<string, any>
        const operation = doc.paths['/api/v1/logs/stream'].get
        expect(operation.operationId).toBe('logs.stream')
        expect(operation.responses['200'].content).toHaveProperty(
            'text/event-stream'
        )
        expect(operation.responses['200'].content).not.toHaveProperty(
            'application/json'
        )
        expect(
            operation.responses['200'].content['text/event-stream'].schema.$ref
        ).toBe('#/components/schemas/RuntimeLogStream')
        expect(
            doc.components.schemas.RuntimeLogStream['x-deployer-sse-event'].$ref
        ).toBe('#/components/schemas/RuntimeLogLine')
        const names = (
            operation.parameters as
                { $ref?: string; in?: string; name?: string }[] | undefined
        )?.map(
            (parameter) =>
                parameter.$ref ??
                `${parameter.in ?? ''}:${parameter.name ?? ''}`
        )
        expect(names).toEqual(
            expect.arrayContaining([
                '#/components/parameters/RuntimeVersion',
                '#/components/parameters/LastEventId',
                'query:level',
                'query:stream',
                'query:after',
                'query:tail',
                'query:follow',
            ])
        )
    })

    it('documents config.watch and flags.watch SSE streams with their event schemas', async () => {
        const doc = (await generateOpenApiDocument()) as Record<string, any>
        const streams = [
            [
                '/api/v1/config/watch',
                'config.watch',
                'RuntimeConfigWatchStream',
                'RuntimeConfigWatchEvent',
            ],
            [
                '/api/v1/flags/watch',
                'flags.watch',
                'RuntimeFlagWatchStream',
                'RuntimeFlagWatchEvent',
            ],
        ] as const
        for (const [path, operationId, streamSchema, eventSchema] of streams) {
            const operation = doc.paths[path].get
            expect(operation.operationId).toBe(operationId)
            expect(operation.responses['200'].content).toHaveProperty(
                'text/event-stream'
            )
            expect(operation.responses['200'].content).not.toHaveProperty(
                'application/json'
            )
            expect(
                operation.responses['200'].content['text/event-stream'].schema
                    .$ref
            ).toBe(`#/components/schemas/${streamSchema}`)
            expect(
                doc.components.schemas[streamSchema]['x-deployer-sse-event']
                    .$ref
            ).toBe(`#/components/schemas/${eventSchema}`)
            const names = (
                operation.parameters as
                    { $ref?: string; in?: string; name?: string }[] | undefined
            )?.map(
                (parameter) =>
                    parameter.$ref ??
                    `${parameter.in ?? ''}:${parameter.name ?? ''}`
            )
            expect(names).toEqual(
                expect.arrayContaining([
                    '#/components/parameters/LastEventId',
                    'query:after',
                ])
            )
        }
    })

    it('documents flag evaluation as a POST with the evaluate input schema', async () => {
        const doc = (await generateOpenApiDocument()) as Record<string, any>
        const operation = doc.paths['/api/v1/flags/evaluate'].post
        expect(operation.operationId).toBe('flags.evaluate')
        expect(operation.requestBody).toBeDefined()
        expect(operation.responses['200'].content).toHaveProperty(
            'application/json'
        )
    })

    it('documents G05 peer auth and access-log operations with registry ids', async () => {
        const doc = (await generateOpenApiDocument()) as Record<string, any>
        const expected = [
            [
                '/api/v1/auth/peer-assertion',
                'post',
                'auth.peerAssertion',
                'assertion',
                'RuntimePeerAssertionMintInput',
                'RuntimePeerAssertionMintOutput',
            ],
            [
                '/api/v1/auth/peer/verify',
                'post',
                'auth.peerVerify',
                'verified',
                'RuntimePeerAssertionVerifyInput',
                'RuntimePeerAssertionVerifyOutput',
            ],
            [
                '/api/v1/access-log',
                'get',
                'accessLog.query',
                'serviceId',
                'RuntimeAccessLogQuery',
                'RuntimeAccessLogResponse',
            ],
        ] as const
        for (const [
            path,
            method,
            operationId,
            outputProperty,
            inputSchema,
            outputSchema,
        ] of expected) {
            const operation = doc.paths[path][method]
            expect(operation.operationId, path).toBe(operationId)
            const responseSchema =
                operation.responses['200'].content['application/json'].schema
            expect(responseSchema.type, path).toBe('object')
            expect(responseSchema.properties, path).toHaveProperty(
                outputProperty
            )
            if (method === 'post') {
                const requestSchema =
                    operation.requestBody.content['application/json'].schema
                expect(requestSchema.type, path).toBe('object')
                expect(
                    Object.keys(requestSchema.properties).length,
                    path
                ).toBeGreaterThan(0)
            } else {
                const parameterNames = (
                    operation.parameters as { name?: string }[]
                )
                    .map((parameter) => parameter.name)
                    .filter((name): name is string => name !== undefined)
                expect(parameterNames, path).toEqual(
                    expect.arrayContaining([
                        'window',
                        'hostname',
                        'cursor',
                        'limit',
                    ])
                )
            }
            expect(
                doc.components.schemas[inputSchema],
                inputSchema
            ).toBeDefined()
            expect(
                doc.components.schemas[outputSchema],
                outputSchema
            ).toBeDefined()
        }
    })

    it('documents H05 logs.tail and metrics.stream SSE streams', async () => {
        const doc = (await generateOpenApiDocument()) as Record<string, any>
        const streams = [
            [
                '/api/v1/logs/tail',
                'logs.tail',
                'RuntimeLogTailStream',
                'RuntimeLogTailEvent',
                [
                    'mode',
                    'level',
                    'stream',
                    'text',
                    'fields',
                    'after',
                    'since',
                    'until',
                    'tail',
                    'follow',
                    'maxBuffer',
                ],
            ],
            [
                '/api/v1/metrics/stream',
                'metrics.stream',
                'RuntimeMetricsStream',
                'RuntimeMetricStreamEvent',
                [
                    'metric',
                    'labels',
                    'after',
                    'tail',
                    'follow',
                    'mode',
                    'bucketSeconds',
                    'since',
                    'until',
                ],
            ],
        ] as const
        for (const [
            path,
            operationId,
            streamSchema,
            eventSchema,
            queryNames,
        ] of streams) {
            const operation = doc.paths[path].get
            expect(operation.operationId, path).toBe(operationId)
            expect(operation.responses['200'].content).toHaveProperty(
                'text/event-stream'
            )
            expect(operation.responses['200'].content).not.toHaveProperty(
                'application/json'
            )
            expect(
                operation.responses['200'].content['text/event-stream'].schema
                    .$ref,
                path
            ).toBe(`#/components/schemas/${streamSchema}`)
            expect(
                doc.components.schemas[streamSchema]['x-deployer-sse-event']
                    .$ref,
                path
            ).toBe(`#/components/schemas/${eventSchema}`)
            expect(
                doc.components.schemas[eventSchema],
                eventSchema
            ).toBeDefined()
            expect(
                doc.components.schemas[eventSchema]['x-deployer-sse-event'],
                eventSchema
            ).toBeUndefined()
            const names = (
                operation.parameters as {
                    $ref?: string
                    in?: string
                    name?: string
                }[]
            ).map(
                (parameter) =>
                    parameter.$ref ??
                    `${parameter.in ?? ''}:${parameter.name ?? ''}`
            )
            expect(names, path).toEqual(
                expect.arrayContaining([
                    '#/components/parameters/RuntimeVersion',
                    '#/components/parameters/LastEventId',
                    ...queryNames.map((name) => `query:${name}`),
                ])
            )
        }
    })

    it('documents H05 conditional watchPoll headers and typed 304/200 bodies', async () => {
        const doc = (await generateOpenApiDocument()) as Record<string, any>
        expect(doc.components.parameters.IfNoneMatch).toMatchObject({
            name: 'if-none-match',
            in: 'header',
            required: false,
        })
        expect(doc.components.parameters.IfModifiedSince).toMatchObject({
            name: 'if-modified-since',
            in: 'header',
            required: false,
        })
        expect(doc.components.headers.Etag).toBeDefined()
        expect(doc.components.headers.LastModified).toBeDefined()
        for (const [path, responseSchema, outputField] of [
            [
                '/api/v1/config/watch/poll',
                'RuntimeConfigWatchPollResponse',
                'revision',
            ],
            [
                '/api/v1/flags/watch/poll',
                'RuntimeFlagWatchPollResponse',
                'version',
            ],
        ] as const) {
            const operation = doc.paths[path].get
            const parameterRefs = (
                operation.parameters as { $ref?: string }[]
            ).map((parameter) => parameter.$ref)
            expect(parameterRefs, path).toEqual(
                expect.arrayContaining([
                    '#/components/parameters/IfNoneMatch',
                    '#/components/parameters/IfModifiedSince',
                ])
            )
            const successHeaders = operation.responses['200'].headers
            expect(successHeaders, path).toHaveProperty('ETag')
            expect(successHeaders, path).toHaveProperty('Last-Modified')
            const schema = doc.components.schemas[responseSchema]
            expect(schema, path).toBeDefined()
            expect(schema.required, path).toEqual(
                expect.arrayContaining([
                    'httpStatus',
                    'notModified',
                    'timedOut',
                    'cursor',
                    'etag',
                    'lastModified',
                    outputField,
                ])
            )
            expect(schema.properties.httpStatus.anyOf, path).toBeDefined()
        }
    })

    it('documents H05 metrics emit, scrape-config, collectors and flag batch routes', async () => {
        const doc = (await generateOpenApiDocument()) as Record<string, any>
        expect(doc.paths['/api/v1/metrics/emit'].post.operationId).toBe(
            'metrics.emit'
        )
        expect(doc.paths['/api/v1/metrics/scrape-config'].get.operationId).toBe(
            'metrics.scrapeConfig.get'
        )
        expect(
            doc.paths['/api/v1/metrics/scrape-config'].post.operationId
        ).toBe('metrics.scrapeConfig.set')
        expect(
            doc.paths['/api/v1/metrics/scrape-config'].delete.operationId
        ).toBe('metrics.scrapeConfig.delete')
        expect(doc.paths['/api/v1/metrics/collectors'].get.operationId).toBe(
            'metrics.collectors.list'
        )
        expect(
            doc.paths['/api/v1/metrics/collectors/{collectorId}/run'].post
                .operationId
        ).toBe('metrics.collectors.run')
        expect(doc.paths['/api/v1/flags/evaluate-batch'].post.operationId).toBe(
            'flags.evaluateBatch'
        )
        expect(doc.paths['/api/v1/config/history'].get.operationId).toBe(
            'config.history'
        )
        expect(doc.paths['/api/v1/flags/history'].get.operationId).toBe(
            'flags.history'
        )
        expect(doc.paths['/api/v1/access-log/sources'].get.operationId).toBe(
            'accessLog.sources'
        )
        expect(
            doc.components.schemas.RuntimeConfigWatchPollResponse
        ).toBeDefined()
        expect(
            doc.components.schemas.RuntimeFlagEvaluateBatchOutput
        ).toBeDefined()
        expect(doc.components.schemas.RuntimeMetricCollectors).toBeDefined()
    })

    it('documents all component responses with canonical error schema references', async () => {
        const doc = (await generateOpenApiDocument()) as Record<string, any>
        for (const [name, response] of Object.entries(
            doc.components.responses as Record<
                string,
                {
                    headers?: Record<string, unknown>
                    content: {
                        'application/json': {
                            schema: { $ref: string }
                        }
                    }
                }
            >
        )) {
            expect(response.headers, name).toHaveProperty('X-Request-Id')
            expect(response.headers, name).toHaveProperty(
                'X-Deployer-Runtime-Version'
            )
            expect(response.content['application/json'].schema.$ref).toMatch(
                /^#\/components\/schemas\/Runtime(ErrorBody|VersionMismatchError)$/
            )
        }
    })
})

describe('protocol JSON Schema artifacts', () => {
    it('generates every required draft 2020-12 schema and manifest', () => {
        const artifacts = generateJsonSchemaArtifacts()
        expect(artifacts.map((artifact) => artifact.name)).toEqual(
            REQUIRED_SCHEMAS
        )
        for (const artifact of artifacts) {
            expect(artifact.schema.$schema).toBe(
                'https://json-schema.org/draft/2020-12/schema'
            )
        }
        const manifest = generateJsonSchemaManifest()
        expect(manifest.protocolVersion).toBe(1)
        expect(manifest.schemas.map((entry) => entry.name)).toEqual(
            REQUIRED_SCHEMAS
        )
        for (const entry of manifest.schemas) {
            expect(entry.file).toBe(`${entry.name}.json`)
        }
        const byName = new Map(
            artifacts.map((artifact) => [artifact.name, artifact.schema])
        )
        const errorBody = byName.get('runtimeErrorBody') as Record<string, any>
        expect([...errorBody.properties.code.enum].sort()).toEqual(
            [...RUNTIME_ERROR_CODES].sort()
        )
        const query = byName.get('runtimeLogStreamQuery') as Record<string, any>
        expect(Object.keys(query.properties).sort()).toEqual([
            'after',
            'follow',
            'level',
            'stream',
            'tail',
        ])
        const page = byName.get('runtimePaginationPage') as Record<string, any>
        expect(page.properties).toHaveProperty('items')
        expect(page.properties).toHaveProperty('nextCursor')
    })

    it('formats checked-in artifacts deterministically with 2 spaces and trailing newline', async () => {
        const first = await generateArtifacts()
        const second = await generateArtifacts()
        expect([...first.files.entries()]).toEqual([...second.files.entries()])
        for (const [file, content] of first.files) {
            expect(content.endsWith('\n'), file).toBe(true)
            expect(content.endsWith('\n\n'), file).toBe(false)
            expect(content.split('\n')[1]?.startsWith('  '), file).toBe(true)
        }
        expect(first.files.has('protocol/openapi.json')).toBe(true)
        expect(first.files.has('protocol/schema/manifest.json')).toBe(true)
        expect(ROOT.pathname.length).toBeGreaterThan(0)
    })
})
