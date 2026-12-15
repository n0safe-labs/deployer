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
    'runtimeErrorBody',
    'runtimeErrorPayload',
    'runtimePaginationPage',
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
                '/api/v1/discovery/services',
                '/api/v1/discovery/services/{name}',
                '/api/v1/logs',
                '/api/v1/logs/stream',
            ])
        )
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
