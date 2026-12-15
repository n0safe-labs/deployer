import { oc } from '@orpc/contract'
import { OpenAPIGenerator } from '@orpc/openapi'
import { ZodToJsonSchemaConverter } from '@orpc/zod'
import { describe, expect, it } from 'vitest'

import { runtimeLogStreamContract, runtimeLogStreamQuerySchema } from '../logs'
import { runtimeInfoContract } from './info'
import {
    RUNTIME_DEFAULT_BODY_LIMIT_BYTES,
    RUNTIME_DEFAULT_TIMEOUT_MS,
    RUNTIME_MAX_VERSION_HEADER,
    RUNTIME_MIN_VERSION_HEADER,
    RUNTIME_REQUEST_ID_HEADER,
    RUNTIME_SSE_HEARTBEAT_MS,
    RUNTIME_SSE_SILENCE_TIMEOUT_MS,
    RUNTIME_VERSION_HEADER,
    runtimeErrorBodySchema,
    runtimeErrorCodeSchema,
    runtimeErrorPayloadSchema,
    runtimeErrorStatus,
    runtimeMaxProtocolVersion,
    runtimeMinProtocolVersion,
    runtimeProcedureFeature,
    runtimeProtocolVersion,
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
        expect(runtimeProcedureFeature('/v1/discovery/services')).toBe(
            'discovery'
        )
        expect(runtimeProcedureFeature('/v1/discovery/services/{name}')).toBe(
            'discovery'
        )
        expect(runtimeProcedureFeature('/v1/logs')).toBe('logs')
        expect(runtimeProcedureFeature('/api/v1/logs/stream')).toBe('logs')
        expect(runtimeProcedureFeature('/v1/unknown')).toBeUndefined()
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
