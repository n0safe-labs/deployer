import { OpenAPIGenerator } from '@orpc/openapi'
import { ZodToJsonSchemaConverter } from '@orpc/zod'
import { describe, expect, it } from 'vitest'

import { runtimeConfigGetContract, runtimeConfigSnapshotSchema } from './config'
import { runtimeConfigContract } from './index'

const CONFIG_PATH = '/v1/config'

const SNAPSHOT_FIELDS = [
    'deploymentId',
    'serviceId',
    'projectId',
    'environment',
    'environmentId',
    'environmentName',
    'environmentKind',
    'variables',
    'generatedAt',
]

const VARIABLE_FIELDS = ['key', 'source', 'scope', 'secret', 'value']

const STANDARD_ERROR_CODES = [
    'NOT_FOUND',
    'BAD_REQUEST',
    'CONFLICT',
    'UNAUTHORIZED',
    'FORBIDDEN',
    'FAILED_DEPENDENCY',
    'BAD_GATEWAY',
]

const SNAPSHOT = {
    deploymentId: 'dep-1',
    serviceId: 'svc-1',
    projectId: 'proj-1',
    environment: 'production',
    environmentId: 'env-1',
    environmentName: 'Production',
    environmentKind: 'production',
    variables: [
        {
            key: 'DATABASE_URL',
            source: 'project',
            scope: 'runtime',
            secret: false,
            value: 'postgres://db/app',
        },
    ],
    generatedAt: '2026-01-01T00:00:00.000Z',
}

const document = (await new OpenAPIGenerator({
    converters: [new ZodToJsonSchemaConverter()],
}).generate(runtimeConfigContract, {
    base: { info: { title: 'Deployer runtime', version: '1' } },
})) as unknown as Record<string, any>

function dereference(schema: Record<string, any>): Record<string, any> {
    const ref: unknown = schema.$ref
    if (typeof ref !== 'string') {
        return schema
    }

    const name = ref.split('/').pop() ?? ''
    const target = document.components?.schemas?.[name]
    expect(target).toBeDefined()
    return target
}

function operationAt(path: string): Record<string, any> {
    const operation = document.paths?.[path]?.get
    expect(operation).toBeDefined()
    return operation
}

function responseSchema(path: string): Record<string, any> {
    const content = operationAt(path).responses?.['200']?.content
    const schema = content?.['application/json']?.schema
    expect(schema).toBeDefined()
    return dereference(schema)
}

function errorCodes(contract: unknown): string[] {
    const errorMap = (
        contract as { '~orpc'?: { errorMap?: Record<string, unknown> } }
    )['~orpc']?.errorMap
    expect(errorMap).toBeDefined()
    return Object.keys(errorMap ?? {})
}

describe('runtime config contract', () => {
    it('serves the snapshot on /v1/config', () => {
        expect(operationAt(CONFIG_PATH)).toBeDefined()
    })

    it('documents the snapshot fields as required', () => {
        const schema = responseSchema(CONFIG_PATH)

        expect(Object.keys(schema.properties).sort()).toEqual(
            [...SNAPSHOT_FIELDS].sort()
        )
        expect((schema.required ?? []).sort()).toEqual(
            [...SNAPSHOT_FIELDS].sort()
        )
    })

    it('documents every config variable field as required', () => {
        const items = dereference(
            responseSchema(CONFIG_PATH).properties.variables.items
        )

        expect(Object.keys(items.properties).sort()).toEqual(
            [...VARIABLE_FIELDS].sort()
        )
        expect((items.required ?? []).sort()).toEqual(
            [...VARIABLE_FIELDS].sort()
        )
    })

    it('accepts the empty object the zero-input GET sends', async () => {
        const schema = (
            runtimeConfigGetContract as unknown as {
                '~orpc': {
                    inputSchemas: readonly {
                        '~standard': {
                            validate: (input: unknown) => Promise<{
                                issues?: unknown
                            }>
                        }
                    }[]
                }
            }
        )['~orpc'].inputSchemas[0]

        expect(schema).toBeDefined()
        const result = await schema?.['~standard'].validate({})
        expect(result).not.toHaveProperty('issues')
    })

    it('accepts a valid snapshot and rejects unknown enum values', () => {
        expect(runtimeConfigSnapshotSchema.safeParse(SNAPSHOT).success).toBe(
            true
        )
        expect(
            runtimeConfigSnapshotSchema.safeParse({
                ...SNAPSHOT,
                variables: [{ ...SNAPSHOT.variables[0], source: 'unknown' }],
            }).success
        ).toBe(false)
        expect(
            runtimeConfigSnapshotSchema.safeParse({
                ...SNAPSHOT,
                variables: [{ ...SNAPSHOT.variables[0], scope: 'deploy' }],
            }).success
        ).toBe(false)
        expect(
            runtimeConfigSnapshotSchema.safeParse({
                ...SNAPSHOT,
                variables: [
                    { ...SNAPSHOT.variables[0], value: null, secret: true },
                ],
            }).success
        ).toBe(true)
    })

    it('declares the standard domain error codes', () => {
        expect(errorCodes(runtimeConfigGetContract)).toEqual(
            expect.arrayContaining([...STANDARD_ERROR_CODES])
        )
    })
})
