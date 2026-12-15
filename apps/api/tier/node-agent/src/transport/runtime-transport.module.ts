import { Module } from '@nestjs/common'
import { ConfigService } from '@nestjs/config'
import { oc } from '@orpc/contract'
import { OpenAPIGenerator } from '@orpc/openapi'
import { ZodToJsonSchemaConverter } from '@orpc/zod'
import z from 'zod/v4'

import {
    SocketFiles,
    SocketProbe,
    UnixAuthProvider,
    UnixContextBuilder,
    UnixTransport,
} from '@deployer/effect-unix'
import type { UnixTransportDeps } from '@deployer/effect-unix'
import {
    declareModule,
    EffectHost,
    effectHostProvider,
    serviceLifecycle,
} from '@deployer/nest-effect'
import {
    runtimeDiscoveryContract,
    runtimeErrorBodySchema,
    runtimeErrorCodeSchema,
    runtimeErrorPayloadSchema,
    runtimeInfoSchema,
    runtimeLogLineSchema,
    runtimeLogStreamQuerySchema,
    runtimeLogsContract,
    runtimeLogsPageSchema,
    runtimeMetaContract,
    runtimeProtocolVersion,
    runtimeServiceSchema,
    runtimeWhoamiSchema,
} from '@deployer/runtime-app-contracts'

import {
    type NodeAgentEnv,
    resolveDataDir,
    resolveRuntimeSocketPath,
    resolveSocketOwnership,
    runtimeEnabled,
} from '../config/node-agent.env'
import {
    openRuntimeGovernanceStore,
    RuntimeGovernanceStore,
} from '../local/runtime-audit-store/runtime-audit-store'
import { RuntimeController } from '../modules/runtime/controllers/runtime.controller'
import { RuntimeModule } from '../modules/runtime/runtime.module'
import { RuntimeAuditService } from '../modules/runtime/services/runtime-audit.service'
import { RuntimeContextBuilder } from '../modules/runtime/services/runtime-context-builder.service'
import { DisabledRuntimeTransport } from '../modules/runtime/services/runtime-disabled-transport'
import { RuntimePolicyService } from '../modules/runtime/services/runtime-policy.service'
import { RuntimeQuotaService } from '../modules/runtime/services/runtime-quota.service'
import { WorkloadTokenVerifier } from '../modules/runtime/services/workload-token-verifier.service'

import type { AnyRouter } from '@orpc/server'

/**
 * The contract router this socket serves.
 *
 * The contracts package deliberately exports its modules individually (no
 * combined root router), so the composition happens here, in the app that
 * serves it — the same `oc.router({...})` the SDK and the example compose.
 */
export const runtimeAppContract = oc.router({
    meta: runtimeMetaContract,
    discovery: runtimeDiscoveryContract,
    logs: runtimeLogsContract,
})

/** The implemented router token: the controller procedures, assembled below. */
export const RUNTIME_ROUTER = Symbol('node-agent-runtime:router')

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

const runtimePaginationPageSchema = z
    .object({
        items: z.array(z.unknown()),
        nextCursor: z.string().nullable(),
    })
    .loose()

const RUNTIME_OPENAPI_VERSION = '3.1.0'
const RUNTIME_API_VERSION_PREFIX = '/api/v1'

function generateOpenApiSchemas(): Record<string, Record<string, unknown>> {
    const convert = (
        schema: unknown,
        io: 'input' | 'output' = 'output'
    ): Record<string, unknown> =>
        z.toJSONSchema(schema as z.ZodType, {
            target: 'draft-2020-12',
            io,
        })
    const artifacts = [
        { name: 'runtimeInfo', schema: runtimeInfoSchema },
        { name: 'runtimeWhoami', schema: runtimeWhoamiSchema },
        { name: 'runtimeService', schema: runtimeServiceSchema },
        { name: 'runtimeLogsPage', schema: runtimeLogsPageSchema },
        { name: 'runtimeLogLine', schema: runtimeLogLineSchema },
        {
            name: 'runtimeLogStreamQuery',
            schema: runtimeLogStreamQuerySchema,
            io: 'input' as const,
        },
        { name: 'runtimeErrorBody', schema: runtimeErrorBodySchema },
        { name: 'runtimeErrorPayload', schema: runtimeErrorPayloadSchema },
        {
            name: 'runtimePaginationPage',
            schema: runtimePaginationPageSchema,
        },
    ] as const
    const schemas: Record<string, Record<string, unknown>> = {}
    for (const artifact of artifacts) {
        schemas[capitalize(artifact.name)] = stripSchemaDialect(
            convert(artifact.schema, 'io' in artifact ? artifact.io : 'output')
        )
    }
    schemas.RuntimeVersionMismatchError = stripSchemaDialect(
        convert(
            runtimeErrorBodySchema.extend({
                code: z.literal('FAILED_PRECONDITION'),
                requestId: z.string(),
                minVersion: z.number().int().positive(),
                maxVersion: z.number().int().positive(),
            })
        )
    )
    schemas.RuntimeLogStream = {
        type: 'string',
        description:
            'Server-sent event stream. Message frames are `event: message`, `id: <opaque durable cursor>`, `data: <runtimeLogLine JSON>`; heartbeat comments use `:`, terminal frames use `event: close` or `event: error`.',
        'x-deployer-sse-event': {
            $ref: '#/components/schemas/RuntimeLogLine',
        },
    }
    return schemas
}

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
 * Generate the canonical OpenAPI 3.1.0 document from the runtime contracts,
 * matching the checked-in `protocol/openapi.json` artifact: `/api/v1/...`
 * paths, frozen protocol headers, error taxonomy, 426 response and SSE
 * stream schema.
 */
async function generateRuntimeOpenApiDocument(): Promise<unknown> {
    const raw = (await new OpenAPIGenerator({
        converters: [new ZodToJsonSchemaConverter()],
    }).generate(runtimeAppContract, {
        base: {
            info: {
                title: 'Deployer Runtime API',
                version: '1.0.0',
            },
        },
    })) as unknown as JsonObject

    const schemas = generateOpenApiSchemas() as JsonObject
    const streamQuerySchema = schemas.RuntimeLogStreamQuery as JsonObject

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

    const logsStreamPath = `${RUNTIME_API_VERSION_PREFIX}/logs/stream`
    if (paths[logsStreamPath] === undefined) {
        paths[logsStreamPath] = {
            get: {
                operationId: 'logs.stream',
                summary: 'Stream runtime logs',
                description:
                    'Live server-sent event stream of runtime log lines with durable cursors and resume.',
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
            const existingParameters: unknown[] = Array.isArray(
                operation.parameters
            )
                ? operation.parameters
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
            if (path === logsStreamPath) {
                operation.operationId = 'logs.stream'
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
            if (path === logsStreamPath) {
                responses['200'] = {
                    description: 'Event stream of runtime log lines',
                    headers: COMMON_HEADER_REFS,
                    content: {
                        'text/event-stream': {
                            schema: {
                                $ref: '#/components/schemas/RuntimeLogStream',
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

    const allCodes = runtimeErrorCodeSchema.options
    const errorBodySchema = asObject(schemas.RuntimeErrorBody ?? {})
    const errorCodeSchema = asObject(
        asObject(errorBodySchema.properties ?? {}).code ?? {}
    )
    if (JSON.stringify(errorCodeSchema.enum) !== JSON.stringify(allCodes)) {
        errorCodeSchema.enum = allCodes
    }

    return {
        openapi: RUNTIME_OPENAPI_VERSION,
        info: {
            title: 'Deployer Runtime API',
            version: '1.0.0',
            description:
                'Normative protocol v1 specification for the Deployer Runtime API served on the node runtime Unix socket.',
            'x-deployer-runtime-protocol': runtimeProtocolVersion,
        },
        'x-deployer-runtime-protocol': runtimeProtocolVersion,
        servers: [{ url: 'http://deployer' }],
        security: [{ bearerAuth: [] }],
        paths: sortedPaths,
        components: componentsSection(schemas),
    }
}

/**
 * The app-owned workload runtime transport binding.
 *
 * WHY app-owned: no Nest socket code lives in `packages/*`, so this module
 * is the whole binding — auth, context, socket lifecycle ports, router and
 * the transport itself. The transport is the server: there is no Nest
 * `listen()` for this door, and `serviceLifecycle(UnixTransport)` makes Nest
 * init/destroy bind and drain the socket.
 *
 * WHY disabled by default, and why always imported: the door serves only
 * when the deployment sets `NODE_AGENT_RUNTIME_ENABLED=true` (or `1`). The
 * factory below swaps in `DisabledRuntimeTransport` otherwise, whose
 * lifecycle is a no-op, so this module is imported unconditionally — there
 * is no conditional-import precedent in `app.module.ts`, and the switch
 * lives where the socket path is already resolved.
 *
 * WHY plain `@Module` + `declareModule`, static (not a `forRoot` dynamic
 * module): the root imports this module bare and configuration comes from
 * the environment inside the factories, so the providers live on the class.
 * This is the example `nest-runtime` transport's idiom (an internal
 * `*NestModule` class handed to `declareModule`), with its providers on the
 * class instead of behind `forRoot`.
 */
@Module({
    imports: [RuntimeModule],
    providers: [
        // Module-scoped duplication is intentional: `NodeAgentTransportModule`
        // provides its own `effectHostProvider()` in its module too, and both
        // hosts delegate to the same app-wide EffectRuntime context, so
        // services resolved through either host are the app's services.
        effectHostProvider(),
        {
            // `WorkloadTokenVerifier` stays shape-compatible without claiming
            // `UnixAuthProviderShape`: its `verify` requires `NodeState`,
            // `AgentStore` and `NodeIdentity` (`R`), a gap closed at runtime —
            // `host.run` executes the auth bridge in the app-wide context,
            // where the global `AgentLocalModule` exports all three. Nest's
            // `useClass` wiring is token-based, so no factory adapts it, and
            // the verifier needs no boot-time configuration: it reads the node
            // platform secret from `NodeState` per request.
            provide: UnixAuthProvider,
            useClass: WorkloadTokenVerifier,
        },
        {
            // App-wide context via the host; see
            // `runtime-context-builder.service.ts` for why the transport, not
            // a per-controller scope, builds it. The class injects
            // `EffectHost` itself, so `useClass` suffices.
            provide: UnixContextBuilder,
            useClass: RuntimeContextBuilder,
        },
        {
            provide: SocketProbe,
            useClass: SocketProbe.live,
        },
        {
            provide: SocketFiles,
            useClass: SocketFiles.live,
        },
        {
            provide: RuntimeGovernanceStore,
            inject: [ConfigService],
            useFactory: (
                config: ConfigService<NodeAgentEnv, true>
            ): Promise<RuntimeGovernanceStore['Service']> =>
                openRuntimeGovernanceStore(
                    resolveDataDir({
                        NODE_AGENT_DATA_DIR: config.get('NODE_AGENT_DATA_DIR', {
                            infer: true,
                        }),
                    })
                ),
        },
        {
            provide: RuntimeAuditService,
            inject: [RuntimeGovernanceStore],
            useFactory: (
                store: RuntimeGovernanceStore['Service']
            ): RuntimeAuditService['Service'] =>
                new RuntimeAuditService.live(store),
        },
        {
            provide: RuntimeQuotaService,
            inject: [RuntimeGovernanceStore],
            useFactory: (
                store: RuntimeGovernanceStore['Service']
            ): RuntimeQuotaService['Service'] =>
                new RuntimeQuotaService.live(store),
        },
        {
            provide: RuntimePolicyService,
            useFactory: (): RuntimePolicyService['Service'] =>
                new RuntimePolicyService.live(),
        },
        {
            provide: RUNTIME_ROUTER,
            useFactory: (controller: RuntimeController) => {
                const router: AnyRouter = {
                    meta: {
                        info: controller.info(),
                        whoami: controller.whoami(),
                    },
                    discovery: {
                        resolve: controller.resolve(),
                        list: controller.list(),
                    },
                    logs: {
                        query: controller.logs(),
                        stream: controller.stream(),
                    },
                }
                return router
            },
            inject: [RuntimeController],
        },
        {
            provide: UnixTransport,
            // WHY ConfigService: the node-agent idiom (the mesh transport's
            // `config.get(name, { infer: true })` precedent). `AgentLocalModule`
            // registers `ConfigModule.forRoot({ isGlobal: true, validate:
            // parseNodeAgentEnv })`, so the validated env this factory reads
            // is the same parse the rest of the agent boots from — and a spec
            // that sets `process.env` before compiling the module sees its
            // values here too, since the config module reads `process.env`.
            //
            // WHY an async factory: `OpenAPIGenerator.generate` is async, and
            // the spec must exist before the transport is constructed — the
            // transport serves it verbatim and never generates one at
            // runtime. It is generated from the contract router
            // (`runtimeAppContract`), not the implemented router, so the
            // document describes the contract surface this socket serves.
            // A disabled door skips generation entirely.
            useFactory: async (
                host: EffectHost['Service'],
                auth: UnixAuthProvider['Service'],
                contextBuilder: UnixContextBuilder['Service'],
                probe: SocketProbe['Service'],
                files: SocketFiles['Service'],
                audit: RuntimeAuditService['Service'],
                quota: RuntimeQuotaService['Service'],
                policy: RuntimePolicyService['Service'],
                router: AnyRouter,
                config: ConfigService<NodeAgentEnv, true>
            ) => {
                const socketPath = resolveRuntimeSocketPath({
                    NODE_AGENT_RUNTIME_SOCKET: config.get(
                        'NODE_AGENT_RUNTIME_SOCKET',
                        { infer: true }
                    ),
                })

                if (
                    !runtimeEnabled({
                        NODE_AGENT_RUNTIME_ENABLED: config.get(
                            'NODE_AGENT_RUNTIME_ENABLED',
                            { infer: true }
                        ),
                    })
                ) {
                    return new DisabledRuntimeTransport(socketPath)
                }

                const spec: unknown = await generateRuntimeOpenApiDocument()

                const deps: UnixTransportDeps = {
                    options: {
                        path: socketPath,
                        mode: 0o660,
                        owner: resolveSocketOwnership({
                            NODE_AGENT_SOCKET_UID: config.get(
                                'NODE_AGENT_SOCKET_UID',
                                { infer: true }
                            ),
                            NODE_AGENT_SOCKET_GID: config.get(
                                'NODE_AGENT_SOCKET_GID',
                                { infer: true }
                            ),
                        }),
                        openapi: {
                            router,
                            prefix: '/api',
                            spec,
                            specPath: '/openapi.json',
                        },
                    },
                    ports: {
                        // Via `host.run`, not `runUnwrapped`, so request
                        // effects execute with the app container and clock.
                        run: (effect) => host.run(effect),
                        auth,
                        contextBuilder,
                        probe,
                        files,
                        auditSink: audit,
                        rateLimiter: quota,
                        policy,
                    },
                }

                // NOT `useClass`: `UnixTransport.live`'s constructor needs
                // these assembled deps. Bind/close run through
                // `serviceLifecycle(UnixTransport)` below, on the host.
                return new UnixTransport.live(deps)
            },
            inject: [
                EffectHost,
                UnixAuthProvider,
                UnixContextBuilder,
                SocketProbe,
                SocketFiles,
                RuntimeAuditService,
                RuntimeQuotaService,
                RuntimePolicyService,
                RUNTIME_ROUTER,
                ConfigService,
            ],
        },
        // Nest init binds the socket; Nest destroy drains and unlinks it.
        // When the door is disabled the injected instance is the no-op
        // `DisabledRuntimeTransport`, so both stay no-ops.
        serviceLifecycle(UnixTransport),
    ],
    exports: [UnixTransport],
})
class RuntimeTransportNestModule {}

// The claims are the type-level boundary: `provides` is validated against
// Nest's own provider metadata when this file is imported, and `exports` is
// what importers see. Only `UnixTransport` crosses — the auth/context/
// probe/files ports and `EffectHost` are this module's internal wiring
// (the `SupervisorsModule` claim likewise omits the `EffectHost` it
// provides), so they are not claimed. `RUNTIME_ROUTER` and
// `runtimeAppContract` are exported from this file for specs, not claimed
// here: they are not Nest providers a consumer injects across the boundary.
export const RuntimeTransportModule = declareModule(
    RuntimeTransportNestModule,
    { provides: [UnixTransport], exports: [UnixTransport] }
)
