import { oc } from '@orpc/contract'
import { OpenAPIGenerator } from '@orpc/openapi'
import { ZodToJsonSchemaConverter } from '@orpc/zod'
import z from 'zod/v4'

import {
    runtimeAccessLogRouterContract,
    runtimeConfigContract,
    runtimeDatabasesContract,
    runtimeDiscoveryContract,
    runtimeEventsContract,
    runtimeFlagsContract,
    runtimeHealthContract,
    runtimeJobsContract,
    runtimeLogsContract,
    runtimeMetaContract,
    runtimeMetricsContract,
    runtimePeerContract,
    runtimeProcessesContract,
    runtimeProcedureRegistry,
    runtimeSchedulesContract,
    runtimeSecretsContract,
    runtimeStorageContract,
    runtimeUsageContract,
} from '@deployer/runtime-app-contracts'

import {
    RUNTIME_API_VERSION_PREFIX,
    RUNTIME_ERROR_TAXONOMY,
    RUNTIME_OPENAPI_VERSION,
    RUNTIME_PROTOCOL_VERSION,
} from './constants'
import { runtimeVersionMismatchErrorSchema } from './errors'
import { generateJsonSchemaArtifacts } from './json-schemas'

type JsonObject = Record<string, unknown>

const HTTP_METHODS = [
    'get',
    'put',
    'post',
    'delete',
    'options',
    'head',
    'patch',
    'trace',
] as const

function asObject(value: unknown): JsonObject {
    if (typeof value !== 'object' || value === null || Array.isArray(value)) {
        throw new Error('Expected a JSON object')
    }
    return value as JsonObject
}

function capitalize(name: string): string {
    return `${name.slice(0, 1).toUpperCase()}${name.slice(1)}`
}

function stripSchemaDialect(schema: Record<string, unknown>): JsonObject {
    const copy: JsonObject = { ...schema }
    delete copy.$schema
    return copy
}

function queryParametersFromSchema(
    schema: Record<string, unknown>
): JsonObject[] {
    const properties = asObject(schema.properties ?? {})
    return Object.entries(properties).map(([name, propertySchema]) => ({
        in: 'query',
        name,
        required: false,
        schema: propertySchema,
    }))
}

const COMMON_HEADER_REFS = {
    'X-Request-Id': { $ref: '#/components/headers/RequestId' },
    'X-Deployer-Runtime-Version': {
        $ref: '#/components/headers/RuntimeVersion',
    },
}

const VERSION_MISMATCH_HEADERS = {
    ...COMMON_HEADER_REFS,
    'X-Deployer-Runtime-Version-Min': {
        $ref: '#/components/headers/VersionMin',
    },
    'X-Deployer-Runtime-Version-Max': {
        $ref: '#/components/headers/VersionMax',
    },
}

const ERROR_RESPONSES = [
    {
        status: '400',
        key: 'InvalidArgument',
        code: 'INVALID_ARGUMENT',
        description: 'Invalid argument (400 INVALID_ARGUMENT).',
    },
    {
        status: '401',
        key: 'Unauthenticated',
        code: 'UNAUTHENTICATED',
        description:
            'Missing, malformed or rejected bearer token (401 UNAUTHENTICATED).',
    },
    {
        status: '403',
        key: 'PermissionDenied',
        code: 'PERMISSION_DENIED',
        description: 'Token lacks a required scope (403 PERMISSION_DENIED).',
    },
    {
        status: '404',
        key: 'NotFound',
        code: 'NOT_FOUND',
        description: 'Resource not found (404 NOT_FOUND).',
    },
    {
        status: '408',
        key: 'Aborted',
        code: 'ABORTED',
        description: 'Request aborted (408 ABORTED).',
    },
    {
        status: '409',
        key: 'Conflict',
        code: 'CONFLICT',
        description:
            'Conflicting state or Idempotency-Key reuse with a different body (409 CONFLICT).',
    },
    {
        status: '412',
        key: 'FailedPrecondition',
        code: 'FAILED_PRECONDITION',
        description:
            'Precondition or advertised runtime feature not supported (412 FAILED_PRECONDITION).',
    },
    {
        status: '413',
        key: 'PayloadTooLarge',
        code: 'RESOURCE_EXHAUSTED',
        description:
            'Request body exceeds the body limit (413 RESOURCE_EXHAUSTED).',
    },
    {
        status: '429',
        key: 'RateLimited',
        code: 'RESOURCE_EXHAUSTED',
        description:
            'Rate limited or quota exceeded; `retryAfterMs` may be present (429 RESOURCE_EXHAUSTED).',
    },
    {
        status: '500',
        key: 'Internal',
        code: 'INTERNAL',
        description: 'Internal server error (500 INTERNAL).',
    },
    {
        status: '503',
        key: 'Unavailable',
        code: 'UNAVAILABLE',
        description: 'Runtime temporarily unavailable (503 UNAVAILABLE).',
    },
    {
        status: '504',
        key: 'DeadlineExceeded',
        code: 'DEADLINE_EXCEEDED',
        description: 'Request deadline exceeded (504 DEADLINE_EXCEEDED).',
    },
] as const

function errorResponseObject(description: string): JsonObject {
    return {
        description,
        headers: COMMON_HEADER_REFS,
        content: {
            'application/json': {
                schema: { $ref: '#/components/schemas/RuntimeErrorBody' },
            },
        },
    }
}

function componentsSection(schemas: JsonObject): JsonObject {
    const responseComponents: JsonObject = {}
    for (const entry of ERROR_RESPONSES) {
        responseComponents[entry.key] = errorResponseObject(entry.description)
    }
    responseComponents.VersionMismatch = {
        description:
            'Missing, non-numeric or unsupported X-Deployer-Runtime-Version (426 FAILED_PRECONDITION).',
        headers: VERSION_MISMATCH_HEADERS,
        content: {
            'application/json': {
                schema: {
                    $ref: '#/components/schemas/RuntimeVersionMismatchError',
                },
            },
        },
    }

    return {
        securitySchemes: {
            bearerAuth: {
                type: 'http',
                scheme: 'bearer',
                bearerFormat: 'DEPLOYER-WORKLOAD',
            },
        },
        headers: {
            RequestId: {
                description:
                    'Request correlation id, echoed from a safe X-Request-Id or minted by the server.',
                schema: { type: 'string' },
            },
            RuntimeVersion: {
                description: 'Runtime protocol version spoken by the server.',
                schema: { type: 'string', const: '1' },
            },
            VersionMin: {
                description: 'Minimum runtime protocol version accepted.',
                schema: { type: 'string', const: '1' },
            },
            VersionMax: {
                description: 'Maximum runtime protocol version accepted.',
                schema: { type: 'string', const: '1' },
            },
        },
        parameters: {
            RuntimeVersion: {
                name: 'X-Deployer-Runtime-Version',
                in: 'header',
                required: true,
                description:
                    'Runtime protocol major. Required on every /api/... request; missing, non-numeric or unsupported values answer 426.',
                schema: { type: 'string', pattern: '^[0-9]+$' },
            },
            RequestId: {
                name: 'X-Request-Id',
                in: 'header',
                required: false,
                description:
                    'Optional caller correlation id; echoed when safe (1-200 chars of [A-Za-z0-9._:-]), otherwise minted.',
                schema: { type: 'string', maxLength: 200 },
            },
            TimeoutMs: {
                name: 'X-Deployer-Timeout-Ms',
                in: 'header',
                required: false,
                description:
                    'Positive integer request deadline in milliseconds; the server caps it at 30_000 ms by default.',
                schema: { type: 'string', pattern: '^[1-9][0-9]*$' },
            },
            LastEventId: {
                name: 'Last-Event-ID',
                in: 'header',
                required: false,
                description:
                    'Opaque durable SSE cursor to resume after; the `after` query parameter wins when both are present.',
                schema: { type: 'string' },
            },
            IdempotencyKey: {
                name: 'Idempotency-Key',
                in: 'header',
                required: false,
                description:
                    'Mutation idempotency key: same key and body return the original result; same key with a different body answers 409 CONFLICT.',
                schema: { type: 'string' },
            },
        },
        responses: responseComponents,
        schemas,
    }
}

/**
 * Generate the OpenAPI 3.1.0 document from the runtime contracts, normalising
 * paths to `/api/v1/...` and layering the protocol's frozen headers, error
 * taxonomy, 426 response and SSE stream schema.
 */
const SSE_STREAMS = {
    [`${RUNTIME_API_VERSION_PREFIX}/logs/stream`]: {
        operationId: 'logs.stream',
        schemaName: 'RuntimeLogStream',
        eventSchemaName: 'RuntimeLogLine',
        summary: 'Stream runtime logs',
        description:
            'Live server-sent event stream of runtime log lines with durable cursors and resume.',
        responseDescription: 'Event stream of runtime log lines',
        schemaDescription:
            'Server-sent event stream. Message frames are `event: message`, `id: <opaque durable cursor>`, `data: <runtimeLogLine JSON>`; heartbeat comments use `:`, terminal frames use `event: close` or `event: error`.',
        querySchemaName: 'runtimeLogStreamQuery',
    },
    [`${RUNTIME_API_VERSION_PREFIX}/logs/history/stream`]: {
        operationId: 'logs.historyStream',
        schemaName: 'RuntimeLogHistoryStream',
        eventSchemaName: 'RuntimeLogHistoryLine',
        summary: 'Stream persisted runtime log history',
        description:
            'Server-sent event stream of persisted runtime log history with durable cursors and live handoff.',
        responseDescription: 'Event stream of persisted runtime log lines',
        schemaDescription:
            'Server-sent event stream. Message frames are `event: message`, `id: <opaque cursor>`, `data: <runtimeLogHistoryLine JSON>`; heartbeat comments use `:`, terminal frames use `event: close` or `event: error`.',
        querySchemaName: 'runtimeLogHistoryStreamQuery',
    },
    [`${RUNTIME_API_VERSION_PREFIX}/config/watch`]: {
        operationId: 'config.watch',
        schemaName: 'RuntimeConfigWatchStream',
        eventSchemaName: 'RuntimeConfigWatchEvent',
        summary: 'Watch runtime configuration changes',
        description:
            'Live server-sent event stream of runtime configuration revisions with durable cursors and resume.',
        responseDescription: 'Event stream of runtime config watch events',
        schemaDescription:
            'Server-sent event stream. Message frames are `event: message`, `id: <opaque durable cursor>`, `data: <runtimeConfigWatchEvent JSON>`; heartbeat comments use `:`, terminal frames use `event: close` or `event: error`.',
        querySchemaName: 'runtimeConfigWatchQuery',
    },
    [`${RUNTIME_API_VERSION_PREFIX}/flags/watch`]: {
        operationId: 'flags.watch',
        schemaName: 'RuntimeFlagWatchStream',
        eventSchemaName: 'RuntimeFlagWatchEvent',
        summary: 'Watch runtime flag changes',
        description:
            'Live server-sent event stream of runtime flag snapshot revisions with durable cursors and resume.',
        responseDescription: 'Event stream of runtime flag watch events',
        schemaDescription:
            'Server-sent event stream. Message frames are `event: message`, `id: <opaque durable cursor>`, `data: <runtimeFlagWatchEvent JSON>`; heartbeat comments use `:`, terminal frames use `event: close` or `event: error`.',
        querySchemaName: 'runtimeFlagWatchQuery',
    },
    [`${RUNTIME_API_VERSION_PREFIX}/processes/{processId}/logs`]: {
        operationId: 'processes.logs',
        schemaName: 'RuntimeProcessLogsStream',
        eventSchemaName: 'RuntimeProcessLog',
        summary: 'Stream child process logs',
        description:
            'Live server-sent event stream of child process log lines with durable cursors and resume.',
        responseDescription: 'Event stream of child process log lines',
        schemaDescription:
            'Server-sent event stream. Message frames are `event: message`, `id: <opaque durable cursor>`, `data: <runtimeProcessLogLine JSON>`; heartbeat comments use `:`, terminal frames use `event: close` or `event: error`.',
        querySchemaName: 'runtimeProcessLogsQuery',
    },
    [`${RUNTIME_API_VERSION_PREFIX}/events/lifecycle`]: {
        operationId: 'events.lifecycle',
        schemaName: 'RuntimeEventLifecycleStream',
        eventSchemaName: 'RuntimeLifecycleEvent',
        summary: 'Stream lifecycle events',
        description:
            'Live server-sent event stream of ordered lifecycle, child, job, schedule and custom events with durable cursors and resume.',
        responseDescription: 'Event stream of runtime lifecycle events',
        schemaDescription:
            'Server-sent event stream. Message frames are `event: message`, `id: <opaque durable cursor>`, `data: <runtimeLifecycleEvent JSON>`; heartbeat comments use `:`, terminal frames use `event: close` or `event: error`.',
        querySchemaName: 'runtimeLifecycleStreamQuery',
    },
} as const

type SseStreamDefinition = (typeof SSE_STREAMS)[keyof typeof SSE_STREAMS]

function sseStreamForPath(path: string): SseStreamDefinition | undefined {
    return (SSE_STREAMS as Record<string, SseStreamDefinition | undefined>)[
        path
    ]
}

/**
 * Generate the OpenAPI 3.1.0 document from the runtime contracts, normalising
 * paths to `/api/v1/...` and layering the protocol's frozen headers, error
 * taxonomy, 426 response and SSE stream schema.
 */
export async function generateOpenApiDocument(): Promise<JsonObject> {
    const router = oc.router({
        meta: runtimeMetaContract,
        discovery: runtimeDiscoveryContract,
        logs: runtimeLogsContract,
        metrics: runtimeMetricsContract,
        usage: runtimeUsageContract,
        health: runtimeHealthContract,
        config: runtimeConfigContract,
        flags: runtimeFlagsContract,
        storage: runtimeStorageContract,
        databases: runtimeDatabasesContract,
        secrets: runtimeSecretsContract,
        processes: runtimeProcessesContract,
        jobs: runtimeJobsContract,
        schedules: runtimeSchedulesContract,
        events: runtimeEventsContract,
        peer: runtimePeerContract,
        accessLog: runtimeAccessLogRouterContract,
    })

    const raw = (await new OpenAPIGenerator({
        converters: [new ZodToJsonSchemaConverter()],
    }).generate(router, {
        base: {
            info: {
                title: 'Deployer Runtime API',
                version: '1.0.0',
            },
        },
    })) as unknown as JsonObject

    const operationIdByRoute = new Map(
        runtimeProcedureRegistry.map((procedure) => [
            `${procedure.method} ${procedure.path}`,
            procedure.id,
        ])
    )
    const schemaArtifacts = generateJsonSchemaArtifacts()
    const schemas: JsonObject = {}
    for (const artifact of schemaArtifacts) {
        schemas[capitalize(artifact.name)] = stripSchemaDialect(artifact.schema)
    }
    schemas.RuntimeVersionMismatchError = stripSchemaDialect(
        z.toJSONSchema(runtimeVersionMismatchErrorSchema, {
            target: 'draft-2020-12',
        })
    )
    for (const stream of Object.values(SSE_STREAMS)) {
        if (
            stream.eventSchemaName === 'RuntimeProcessLog' &&
            schemas.RuntimeProcessLog === undefined &&
            schemas.RuntimeProcessLogLine !== undefined
        ) {
            schemas.RuntimeProcessLog = structuredClone(
                schemas.RuntimeProcessLogLine
            )
        }
        schemas[stream.schemaName] = {
            type: 'string',
            description: stream.schemaDescription,
            'x-deployer-sse-event': {
                $ref: `#/components/schemas/${stream.eventSchemaName}`,
            },
        }
    }

    const rawPaths = asObject(raw.paths ?? {})
    const paths: JsonObject = {}

    for (const [rawPath, rawItem] of Object.entries(rawPaths)) {
        if (!rawPath.startsWith('/v1/')) {
            throw new Error(
                `Runtime OpenAPI path must start with /v1/: ${rawPath}`
            )
        }
        const path = `${RUNTIME_API_VERSION_PREFIX}${rawPath.slice(3)}`
        paths[path] = structuredClone(rawItem)
    }

    for (const [streamPath, stream] of Object.entries(SSE_STREAMS)) {
        if (paths[streamPath] !== undefined) continue
        const streamQuerySchema =
            schemaArtifacts.find(
                (artifact) => artifact.name === stream.querySchemaName
            )?.schema ?? {}
        paths[streamPath] = {
            get: {
                operationId: stream.operationId,
                summary: stream.summary,
                description: stream.description,
                parameters: [
                    ...queryParametersFromSchema(streamQuerySchema),
                    { $ref: '#/components/parameters/LastEventId' },
                ],
            },
        }
    }

    for (const [path, rawItem] of Object.entries(paths)) {
        const item = asObject(rawItem)
        for (const method of HTTP_METHODS) {
            const rawOperation = item[method]
            if (rawOperation === undefined) continue
            const operation = asObject(rawOperation)
            const registryId = operationIdByRoute.get(
                `${method.toUpperCase()} ${path.slice(4)}`
            )
            if (registryId !== undefined) operation.operationId = registryId
            const existingParameters: unknown[] = Array.isArray(
                operation.parameters
            )
                ? (operation.parameters as unknown[])
                : []
            const hasVersion = existingParameters.some(
                (parameter) =>
                    asObject(parameter).name === 'X-Deployer-Runtime-Version'
            )
            const parameters: unknown[] = [
                { $ref: '#/components/parameters/RuntimeVersion' },
                { $ref: '#/components/parameters/RequestId' },
                { $ref: '#/components/parameters/TimeoutMs' },
                ...existingParameters,
            ]
            const sseStream = sseStreamForPath(path)
            if (sseStream !== undefined) {
                operation.operationId = sseStream.operationId
                const hasLastEventId = parameters.some(
                    (parameter) =>
                        asObject(parameter).name === 'Last-Event-ID' ||
                        asObject(parameter).$ref ===
                            '#/components/parameters/LastEventId'
                )
                if (!hasLastEventId) {
                    parameters.push({
                        $ref: '#/components/parameters/LastEventId',
                    })
                }
            }
            if (!hasVersion) operation.parameters = parameters

            const responses = asObject(operation.responses ?? {})
            if (sseStream !== undefined) {
                responses['200'] = {
                    description: sseStream.responseDescription,
                    headers: COMMON_HEADER_REFS,
                    content: {
                        'text/event-stream': {
                            schema: {
                                $ref: `#/components/schemas/${sseStream.schemaName}`,
                            },
                        },
                    },
                }
            }

            for (const [status, response] of Object.entries(responses)) {
                if (status.startsWith('2')) {
                    const responseObject = asObject(response)
                    responseObject.headers = {
                        ...COMMON_HEADER_REFS,
                        ...(responseObject.headers === undefined
                            ? {}
                            : asObject(responseObject.headers)),
                    }
                }
            }

            for (const entry of ERROR_RESPONSES) {
                responses[entry.status] = {
                    $ref: `#/components/responses/${entry.key}`,
                }
            }
            responses['426'] = {
                $ref: '#/components/responses/VersionMismatch',
            }
            operation.responses = responses
            item[method] = operation
        }
        paths[path] = item
    }

    const sortedPaths: JsonObject = {}
    for (const key of Object.keys(paths).sort()) {
        sortedPaths[key] = paths[key]
    }

    const allCodes = Object.keys(RUNTIME_ERROR_TAXONOMY)
    const errorBodySchema = asObject(schemas.RuntimeErrorBody ?? {})
    const errorCodeSchema = asObject(
        asObject(errorBodySchema.properties ?? {}).code ?? {}
    )
    if (JSON.stringify(errorCodeSchema.enum) !== JSON.stringify(allCodes)) {
        // The schema is generated from the same taxonomy; this guard catches a
        // drift before a misleading document is written.
        errorCodeSchema.enum = allCodes
    }

    return {
        openapi: RUNTIME_OPENAPI_VERSION,
        info: {
            title: 'Deployer Runtime API',
            version: '1.0.0',
            description:
                'Normative protocol v1 specification for the Deployer Runtime API served on the node runtime Unix socket.',
            'x-deployer-runtime-protocol': RUNTIME_PROTOCOL_VERSION,
        },
        'x-deployer-runtime-protocol': RUNTIME_PROTOCOL_VERSION,
        servers: [{ url: 'http://deployer' }],
        security: [{ bearerAuth: [] }],
        paths: sortedPaths,
        components: componentsSection(schemas),
    }
}
