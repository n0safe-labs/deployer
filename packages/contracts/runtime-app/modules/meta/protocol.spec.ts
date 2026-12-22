import { oc } from '@orpc/contract'
import { OpenAPIGenerator } from '@orpc/openapi'
import { ZodToJsonSchemaConverter } from '@orpc/zod'
import { describe, expect, it } from 'vitest'

import { ErrorDefinitionBuilder } from '@deployer/orpc-utils'

import { runtimeLogStreamContract, runtimeLogStreamQuerySchema } from '../logs'
import { runtimeInfoContract } from './info'
import {
    RUNTIME_DEFAULT_BODY_LIMIT_BYTES,
    RUNTIME_DEFAULT_TIMEOUT_MS,
    RUNTIME_MAX_VERSION_HEADER,
    RUNTIME_MIN_VERSION_HEADER,
    RUNTIME_REQUEST_ID_HEADER,
    RUNTIME_SCOPE_CATALOGUE,
    RUNTIME_SERVED_FEATURES,
    RUNTIME_SSE_HEARTBEAT_MS,
    RUNTIME_SSE_SILENCE_TIMEOUT_MS,
    RUNTIME_VERSION_HEADER,
    runtimeDeploymentSchema,
    runtimeErrorBodySchema,
    runtimeErrorCodeSchema,
    runtimeErrorPayloadSchema,
    runtimeErrorStatus,
    runtimeFeatureSchema,
    runtimeMaxProtocolVersion,
    runtimeMinProtocolVersion,
    runtimePayloadTooLargeError,
    runtimeProcedureFeature,
    runtimeProcedureForPath,
    runtimeProcedureRegistry,
    runtimeProtocolVersion,
    runtimeScopeSchema,
    runtimeWhoamiSchema,
} from './protocol'

describe('runtime protocol constants', () => {
    it('freezes the v1 version, headers, limits and timeout values', () => {
        expect(runtimeProtocolVersion).toBe(1)
        expect(runtimeMinProtocolVersion).toBe(1)
        expect(runtimeMaxProtocolVersion).toBe(1)
        expect(RUNTIME_VERSION_HEADER).toBe('x-deployer-runtime-version')
        expect(RUNTIME_MIN_VERSION_HEADER).toBe(
            'x-deployer-runtime-version-min'
        )
        expect(RUNTIME_MAX_VERSION_HEADER).toBe(
            'x-deployer-runtime-version-max'
        )
        expect(RUNTIME_REQUEST_ID_HEADER).toBe('x-request-id')
        expect(RUNTIME_DEFAULT_BODY_LIMIT_BYTES).toBe(16 * 1024 * 1024)
        expect(RUNTIME_DEFAULT_TIMEOUT_MS).toBe(30_000)
        expect(RUNTIME_SSE_HEARTBEAT_MS).toBe(15_000)
        expect(RUNTIME_SSE_SILENCE_TIMEOUT_MS).toBe(45_000)
    })
})

describe('runtime error taxonomy', () => {
    it('declares the eleven canonical codes and their HTTP statuses', () => {
        expect(runtimeErrorCodeSchema.options).toEqual([
            'INVALID_ARGUMENT',
            'UNAUTHENTICATED',
            'PERMISSION_DENIED',
            'NOT_FOUND',
            'CONFLICT',
            'FAILED_PRECONDITION',
            'RESOURCE_EXHAUSTED',
            'UNAVAILABLE',
            'DEADLINE_EXCEEDED',
            'INTERNAL',
            'ABORTED',
        ])
        expect(runtimeErrorStatus).toEqual({
            INVALID_ARGUMENT: 400,
            UNAUTHENTICATED: 401,
            PERMISSION_DENIED: 403,
            NOT_FOUND: 404,
            CONFLICT: 409,
            FAILED_PRECONDITION: 412,
            RESOURCE_EXHAUSTED: 429,
            UNAVAILABLE: 503,
            DEADLINE_EXCEEDED: 504,
            INTERNAL: 500,
            ABORTED: 408,
        })
    })

    it('accepts the canonical envelope and rejects an unknown code', () => {
        expect(
            runtimeErrorBodySchema.safeParse({
                code: 'PERMISSION_DENIED',
                message: 'nope',
                requestId: 'req-1',
                reason: 'SCOPE_MISSING',
                retryable: false,
                details: { feature: 'logs' },
            }).success
        ).toBe(true)
        expect(
            runtimeErrorBodySchema.safeParse({
                code: 'FORBIDDEN',
                message: 'nope',
            }).success
        ).toBe(false)
    })

    it('accepts the typed error payload shape', () => {
        expect(
            runtimeErrorPayloadSchema.parse({
                statusCode: 412,
                code: 'FAILED_PRECONDITION',
                message: 'feature unsupported',
                orpcCode: 'FAILED_PRECONDITION',
                requestId: 'req-1',
                details: {
                    feature: 'logs',
                    supportedFeatures: ['identity'],
                },
            })
        ).toMatchObject({ statusCode: 412 })
    })
})

describe('runtimeProcedureFeature', () => {
    it('maps every procedure path and tolerates the /api mount prefix', () => {
        expect(runtimeProcedureFeature('/v1/meta')).toBe('identity')
        expect(runtimeProcedureFeature('/v1/meta/whoami')).toBe('identity')
        expect(runtimeProcedureFeature('/api/v1/meta/whoami')).toBe('identity')
        expect(runtimeProcedureFeature('/v1/meta/deployment')).toBe('identity')
        expect(runtimeProcedureFeature('/v1/discovery/services')).toBe(
            'discovery'
        )
        expect(runtimeProcedureFeature('/v1/discovery/services/{name}')).toBe(
            'discovery'
        )
        expect(runtimeProcedureFeature('/v1/discovery/services/api/wait')).toBe(
            'discovery'
        )
        expect(runtimeProcedureFeature('/v1/logs')).toBe('logs')
        expect(runtimeProcedureFeature('/api/v1/logs/stream')).toBe('logs')
        expect(runtimeProcedureFeature('/v1/logs/emit')).toBe('logs')
        expect(runtimeProcedureFeature('/v1/logs/history')).toBe('logs')
        expect(runtimeProcedureFeature('/api/v1/logs/history/stream')).toBe(
            'logs'
        )
        expect(runtimeProcedureFeature('/v1/config')).toBe('config')
        expect(runtimeProcedureFeature('/api/v1/config/watch')).toBe('config')
        expect(runtimeProcedureFeature('/v1/flags')).toBe('flags')
        expect(runtimeProcedureFeature('/v1/flags/evaluate')).toBe('flags')
        expect(runtimeProcedureFeature('/api/v1/flags/watch')).toBe('flags')
        expect(runtimeProcedureFeature('/v1/metrics')).toBe('metrics')
        expect(runtimeProcedureFeature('/v1/metrics/series')).toBe('metrics')
        expect(runtimeProcedureFeature('/api/v1/metrics/scrape')).toBe(
            'metrics'
        )
        expect(runtimeProcedureFeature('/v1/usage')).toBe('usage')
        expect(runtimeProcedureFeature('/api/v1/usage')).toBe('usage')
        expect(runtimeProcedureFeature('/v1/health')).toBe('health')
        expect(runtimeProcedureFeature('/v1/health/report')).toBe('health')
        expect(runtimeProcedureFeature('/api/v1/health/history')).toBe('health')
        expect(runtimeProcedureFeature('/v1/auth/peer-assertion')).toBe('auth')
        expect(runtimeProcedureFeature('/api/v1/auth/peer/verify')).toBe('auth')
        expect(runtimeProcedureFeature('/v1/auth/other')).toBe('auth')
        expect(runtimeProcedureFeature('/v1/access-log')).toBe('access_log')
        expect(runtimeProcedureFeature('/v1/access-log/more')).toBe(
            'access_log'
        )
        expect(runtimeProcedureFeature('/v1/storage/volumes')).toBe('storage')
        expect(runtimeProcedureFeature('/api/v1/storage/presign/get')).toBe(
            'storage'
        )
        expect(runtimeProcedureFeature('/v1/databases')).toBe('database')
        expect(runtimeProcedureFeature('/api/v1/databases/branches')).toBe(
            'database'
        )
        expect(runtimeProcedureFeature('/v1/secrets')).toBe('secrets')
        expect(runtimeProcedureFeature('/api/v1/secrets/read')).toBe('secrets')
        expect(runtimeProcedureFeature('/v1/unknown')).toBeUndefined()
    })

    it('declares the payload-too-large error with the canonical 413 payload', () => {
        const definition = runtimePayloadTooLargeError(
            (code) => new ErrorDefinitionBuilder(code)
        )._getDefinition()
        expect(definition).toMatchObject({
            code: 'PAYLOAD_TOO_LARGE',
            message: 'Payload too large',
            status: 413,
        })
        expect(definition.data).toBe(runtimeErrorPayloadSchema)
    })
})

describe('runtime procedure registry', () => {
    it('uses unique procedure ids, actions and valid feature/scope vocabulary', () => {
        const ids = runtimeProcedureRegistry.map((entry) => entry.id)
        expect(new Set(ids).size).toBe(ids.length)
        for (const entry of runtimeProcedureRegistry) {
            expect(entry.action).toBe(entry.id)
            expect(['GET', 'POST', 'DELETE']).toContain(entry.method)
            expect(entry.path.startsWith('/v1/')).toBe(true)
            if (entry.feature !== null) {
                expect(runtimeFeatureSchema.options).toContain(entry.feature)
                expect(RUNTIME_SERVED_FEATURES).toContain(entry.feature)
            }
            if (entry.scope !== null) {
                expect(runtimeScopeSchema.options).toContain(entry.scope)
            }
        }
    })

    it('maps every registry path back to its definition with and without /api', () => {
        for (const entry of runtimeProcedureRegistry) {
            expect(runtimeProcedureForPath(entry.path, entry.method)).toBe(
                entry
            )
            expect(
                runtimeProcedureForPath(`/api${entry.path}`, entry.method)
            ).toBe(entry)
            expect(runtimeProcedureForPath(entry.path)?.path).toBe(entry.path)
        }
    })

    it('resolves concrete discovery names and does not let resolve swallow /wait', () => {
        expect(runtimeProcedureForPath('/v1/discovery/services/api')?.id).toBe(
            'discovery.resolve'
        )
        expect(
            runtimeProcedureForPath('/api/v1/discovery/services/api/wait')?.id
        ).toBe('discovery.wait')
        expect(
            runtimeProcedureForPath('/v1/discovery/services/api/wait')?.id
        ).toBe('discovery.wait')
    })

    it('registers G05 peer auth and access-log procedures', () => {
        expect(
            runtimeProcedureForPath('/v1/auth/peer-assertion', 'POST')
        ).toMatchObject({
            id: 'auth.peerAssertion',
            feature: 'auth',
            scope: 'auth.peer',
            servedBy: 'agent',
            mutation: true,
        })
        expect(
            runtimeProcedureForPath('/v1/auth/peer/verify', 'POST')
        ).toMatchObject({
            id: 'auth.peerVerify',
            feature: 'auth',
            scope: 'auth.verify',
            servedBy: 'agent',
            mutation: true,
        })
        expect(
            runtimeProcedureForPath('/api/v1/access-log', 'GET')
        ).toMatchObject({
            id: 'accessLog.query',
            feature: 'access_log',
            scope: 'access_log.read',
            servedBy: 'agent',
        })
    })

    it('checks the method when provided', () => {
        expect(runtimeProcedureForPath('/v1/flags/evaluate', 'POST')?.id).toBe(
            'flags.evaluate'
        )
        expect(
            runtimeProcedureForPath('/v1/flags/evaluate', 'GET')
        ).toBeUndefined()
        expect(runtimeProcedureForPath('/v1/meta', 'get')?.id).toBe('meta.info')
    })

    it('registers logs emit/history, metrics, usage and health procedures', () => {
        expect(runtimeProcedureForPath('/v1/logs/emit', 'POST')).toMatchObject({
            id: 'logs.emit',
            feature: 'logs',
            scope: 'logs.write',
            servedBy: 'runtime',
            mutation: true,
        })
        expect(
            runtimeProcedureForPath('/v1/logs/history', 'GET')
        ).toMatchObject({
            id: 'logs.history',
            feature: 'logs',
            scope: 'logs.read',
            servedBy: 'runtime',
        })
        expect(
            runtimeProcedureForPath('/v1/logs/history/stream', 'GET')
        ).toMatchObject({
            id: 'logs.historyStream',
            feature: 'logs',
            scope: 'logs.read',
            servedBy: 'runtime',
            stream: true,
        })
        expect(runtimeProcedureForPath('/v1/metrics')?.id).toBe(
            'metrics.catalog'
        )
        expect(runtimeProcedureForPath('/v1/metrics/series')?.id).toBe(
            'metrics.series'
        )
        expect(runtimeProcedureForPath('/v1/metrics/scrape')?.id).toBe(
            'metrics.scrape'
        )
        expect(runtimeProcedureForPath('/v1/usage')?.id).toBe('usage.get')
        expect(runtimeProcedureForPath('/v1/health')?.id).toBe('health.get')
        expect(
            runtimeProcedureForPath('/v1/health/report', 'POST')
        ).toMatchObject({
            id: 'health.report',
            feature: 'health',
            scope: 'health.report',
            servedBy: 'runtime',
            mutation: true,
        })
        expect(runtimeProcedureForPath('/api/v1/usage')?.id).toBe('usage.get')
        expect(
            runtimeProcedureForPath('/api/v1/health/report', 'POST')?.id
        ).toBe('health.report')
    })

    it('keeps the scope catalogue and served feature tuple ordered', () => {
        expect(RUNTIME_SCOPE_CATALOGUE).toEqual([
            'identity',
            'discovery',
            'config.read',
            'flags.read',
            'logs.read',
            'logs.write',
            'metrics.read',
            'metrics.write',
            'usage.read',
            'health.read',
            'health.report',
            'storage.read',
            'storage.write',
            'database.read',
            'database.write',
            'secrets.metadata',
            'secrets.read',
            'secrets.write',
            'secrets.rotate',
            'processes.read',
            'processes.write',
            'processes.exec',
            'jobs.read',
            'jobs.write',
            'schedules.read',
            'schedules.manage',
            'events.read',
            'events.publish',
            'auth.peer',
            'auth.verify',
            'access_log.read',
            'gateway.exchange',
            'gateway.read',
            'gateway.revoke',
            'network.read',
            'network.manage',
            'webhooks.read',
            'webhooks.manage',
            'cdn.read',
            'cdn.write',
            'sidecars.read',
            'sidecars.manage',
        ])
        expect(runtimeScopeSchema.options).toEqual([...RUNTIME_SCOPE_CATALOGUE])
        expect(RUNTIME_SERVED_FEATURES).toEqual([
            'identity',
            'discovery',
            'config',
            'flags',
            'logs',
            'metrics',
            'usage',
            'health',
            'storage',
            'database',
            'secrets',
            'processes',
            'jobs',
            'schedules',
            'events',
            'auth',
            'access_log',
            'gateway',
            'network',
            'webhooks',
            'cdn',
            'sidecars',
        ])
        expect(runtimeFeatureSchema.options).toEqual([
            'identity',
            'discovery',
            'config',
            'flags',
            'logs',
            'metrics',
            'health',
            'processes',
            'jobs',
            'schedules',
            'events',
            'storage',
            'usage',
            'database',
            'secrets',
            'auth',
            'access_log',
            'gateway',
            'network',
            'webhooks',
            'cdn',
            'sidecars',
        ])
    })
})

describe('runtime deployment and additive whoami fields', () => {
    const deployment = {
        organizationId: '00000000-0000-4000-8000-000000000001',
        projectId: 'prj_1',
        environmentId: '00000000-0000-4000-8000-000000000002',
        environment: 'production',
        deploymentId: 'dep_1',
        serviceId: 'svc_1',
        node: 'node_a',
        release: 'v1.2.3',
        image: 'ghcr.io/deployer/api:1',
        replicas: 2,
        startedAt: '2026-01-01T00:00:00.000Z',
    }

    it('accepts a full deployment row and nullable release/image/replicas/startedAt', () => {
        expect(runtimeDeploymentSchema.safeParse(deployment).success).toBe(true)
        expect(
            runtimeDeploymentSchema.safeParse({
                ...deployment,
                release: null,
                image: null,
                replicas: null,
                startedAt: null,
            }).success
        ).toBe(true)
        expect(
            runtimeDeploymentSchema.safeParse({
                ...deployment,
                environmentId: 'not-a-uuid',
            }).success
        ).toBe(false)
    })

    it('keeps whoami valid without the additive organization/environment fields', () => {
        const old = {
            workloadId: 'wl_1',
            serviceId: 'api',
            deploymentId: 'dep_1',
            projectId: 'prj_1',
            environment: 'production',
            node: 'node_a',
            scopes: ['identity'],
            protocolVersion: 1,
        }
        expect(runtimeWhoamiSchema.safeParse(old).success).toBe(true)
        expect(
            runtimeWhoamiSchema.safeParse({
                ...old,
                organizationId: deployment.organizationId,
                environmentId: deployment.environmentId,
            }).success
        ).toBe(true)
        expect(
            runtimeWhoamiSchema.safeParse({
                ...old,
                organizationId: 'bad',
            }).success
        ).toBe(false)
    })

    it('accepts additive claims, features, effective policy and quota introspection', () => {
        const base = {
            workloadId: 'wl_1',
            serviceId: 'api',
            deploymentId: 'dep_1',
            projectId: 'prj_1',
            environment: 'production',
            node: 'node_a',
            scopes: ['identity', 'usage.read'],
            protocolVersion: 1,
        }
        expect(
            runtimeWhoamiSchema.safeParse({
                ...base,
                gen: 2,
                exp: 1_900_000_000,
                jti: 'credential-1',
                aud: 'deployer-runtime',
                nodes: ['node_a', 'node_b'],
                features: ['identity', 'usage'],
                effectivePolicy: {
                    allowedFeatures: ['identity', 'usage'],
                    deniedProcedures: ['logs.query'],
                    allowedScopes: ['identity', 'usage.read'],
                    scopeKind: 'organization',
                    scopeRef: 'org_1',
                    revision: 3,
                },
                quota: {
                    source: 'runtime_policy',
                    requestWindowMs: 60_000,
                    requestMax: 10,
                    mutationWindowMs: 60_000,
                    mutationMax: 5,
                    maxConcurrency: 2,
                    maxStreams: 1,
                    policyId: 'policy-1',
                    scopeKind: 'workload',
                    scopeRef: 'wl_1',
                    revision: 4,
                    fetchedAt: '2026-01-01T00:00:00.000Z',
                    leaseRetryAfterMs: 500,
                },
            }).success
        ).toBe(true)
        expect(
            runtimeWhoamiSchema.safeParse({
                ...base,
                gen: 0,
                exp: -1,
                jti: '',
                aud: 'other',
                nodes: [],
            }).success
        ).toBe(false)
        expect(
            runtimeWhoamiSchema.safeParse({
                ...base,
                features: ['not-a-feature'],
            }).success
        ).toBe(false)
        expect(
            runtimeWhoamiSchema.safeParse({
                ...base,
                quota: {
                    source: 'default_fallback',
                },
            }).success
        ).toBe(false)
    })
})

const openApiDocument = (await new OpenAPIGenerator({
    converters: [new ZodToJsonSchemaConverter()],
}).generate(
    oc.router({
        meta: runtimeInfoContract,
        stream: runtimeLogStreamContract,
    }),
    { base: { info: { title: 'Deployer Runtime API', version: '1.0.0' } } }
)) as unknown as Record<string, any>

describe('runtime logs stream contract', () => {
    it('serves GET /v1/logs/stream as text/event-stream', () => {
        const operation = openApiDocument.paths?.['/v1/logs/stream']?.get
        expect(operation).toBeDefined()
        expect(
            operation.responses['200'].content['text/event-stream']
        ).toBeDefined()
        expect(
            operation.responses['200'].content['application/json']
        ).toBeUndefined()
    })

    it('documents the query fields without requiring a Last-Event-ID header', () => {
        const names = (
            openApiDocument.paths['/v1/logs/stream'].get.parameters as {
                name: string
                in: string
            }[]
        ).map((parameter) => `${parameter.in}:${parameter.name}`)
        expect(names).toEqual(
            expect.arrayContaining([
                'query:level',
                'query:stream',
                'query:after',
                'query:tail',
                'query:follow',
            ])
        )
        expect(names.some((name) => name.includes('last-event-id'))).toBe(false)
    })

    it('defaults tail to 200 and follow to true in the query schema', () => {
        expect(runtimeLogStreamQuerySchema.parse({})).toEqual({
            tail: 200,
            follow: true,
        })
        expect(
            runtimeLogStreamQuerySchema.parse({
                level: 'info',
                stream: 'stdout',
                after: '2026-01-01T00:00:00.000Z|c1|0',
                tail: 5,
                follow: false,
            })
        ).toMatchObject({ tail: 5, follow: false })
    })
})
