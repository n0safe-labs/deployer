import { OpenAPIGenerator } from '@orpc/openapi'
import { ZodToJsonSchemaConverter } from '@orpc/zod'
import { describe, expect, it } from 'vitest'

import {
    runtimeFlagEvaluationSchema,
    runtimeFlagsEvaluateContract,
    runtimeFlagsEvaluationsSchema,
} from './flags'
import { runtimeFlagsContract } from './index'

const FLAGS_PATH = '/v1/flags'

const EVALUATION_FIELDS = [
    'key',
    'value',
    'kind',
    'source',
    'reason',
    'flagId',
    'scopeKind',
]

const STANDARD_ERROR_CODES = [
    'NOT_FOUND',
    'BAD_REQUEST',
    'CONFLICT',
    'UNAUTHORIZED',
    'FORBIDDEN',
    'FAILED_DEPENDENCY',
    'BAD_GATEWAY',
]

const EVALUATION = {
    key: 'new-ui',
    value: true,
    kind: 'boolean',
    source: 'flag',
    reason: 'matched',
    flagId: 'flag-1',
    scopeKind: 'project',
}

const document = (await new OpenAPIGenerator({
    converters: [new ZodToJsonSchemaConverter()],
}).generate(runtimeFlagsContract, {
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

function queryParameter(name: string): Record<string, any> {
    const parameters = operationAt(FLAGS_PATH).parameters as Record<
        string,
        any
    >[]
    const parameter = parameters.find((entry) => entry.name === name)
    if (parameter === undefined) {
        throw new Error(`query parameter '${name}' is missing`)
    }
    return parameter
}

function inputStandardSchema(contract: unknown): {
    validate: (input: unknown) => Promise<{
        issues?: unknown
        value?: Record<string, any>
    }>
} {
    const descriptor = (
        contract as {
            '~orpc': {
                inputSchemas: readonly {
                    '~standard': {
                        validate: (input: unknown) => Promise<{
                            issues?: unknown
                            value?: Record<string, any>
                        }>
                    }
                }[]
            }
        }
    )['~orpc']
    const schema = descriptor.inputSchemas[0]
    if (schema === undefined) {
        throw new Error('the contract declares no input schema')
    }
    return schema['~standard']
}

function errorCodes(contract: unknown): string[] {
    const errorMap = (
        contract as { '~orpc'?: { errorMap?: Record<string, unknown> } }
    )['~orpc']?.errorMap
    expect(errorMap).toBeDefined()
    return Object.keys(errorMap ?? {})
}

describe('runtime flags contract', () => {
    it('serves the evaluations on /v1/flags', () => {
        expect(operationAt(FLAGS_PATH)).toBeDefined()
    })

    it('documents the optional keys and subjectId query parameters', () => {
        expect(queryParameter('keys')).toMatchObject({ in: 'query' })
        expect(queryParameter('keys').required).not.toBe(true)
        expect(queryParameter('subjectId')).toMatchObject({ in: 'query' })
        expect(queryParameter('subjectId').required).not.toBe(true)
    })

    it('documents the evaluations response fields as required', () => {
        const schema = responseSchema(FLAGS_PATH)

        expect(Object.keys(schema.properties).sort()).toEqual([
            'evaluations',
            'generatedAt',
        ])
        expect((schema.required ?? []).sort()).toEqual([
            'evaluations',
            'generatedAt',
        ])

        const items = dereference(schema.properties.evaluations.items)
        expect(Object.keys(items.properties).sort()).toEqual(
            [...EVALUATION_FIELDS].sort()
        )
        expect((items.required ?? []).sort()).toEqual(
            [...EVALUATION_FIELDS].sort()
        )
    })

    it('validates keys and subjectId bounds', async () => {
        const schema = inputStandardSchema(runtimeFlagsEvaluateContract)

        expect(
            (await schema.validate({ query: { keys: 'a,b', subjectId: 'u' } }))
                .issues
        ).toBeUndefined()
        expect((await schema.validate({ query: {} })).issues).toBeUndefined()
        expect(
            (await schema.validate({ query: { keys: 'x'.repeat(1_001) } }))
                .issues
        ).toBeDefined()
        expect(
            (await schema.validate({ query: { subjectId: '' } })).issues
        ).toBeDefined()
        expect(
            (
                await schema.validate({
                    query: { subjectId: 'x'.repeat(257) },
                })
            ).issues
        ).toBeDefined()
    })

    it('accepts every wire value kind and rejects invalid enums', () => {
        for (const value of [true, 'text', 42, { a: 1 }, [1, 2]]) {
            expect(
                runtimeFlagEvaluationSchema.safeParse({ ...EVALUATION, value })
                    .success
            ).toBe(true)
        }

        expect(
            runtimeFlagEvaluationSchema.safeParse({
                ...EVALUATION,
                kind: 'date',
            }).success
        ).toBe(false)
        expect(
            runtimeFlagEvaluationSchema.safeParse({
                ...EVALUATION,
                source: 'default',
            }).success
        ).toBe(false)
        expect(
            runtimeFlagEvaluationSchema.safeParse({
                ...EVALUATION,
                reason: 'error',
            }).success
        ).toBe(false)
        expect(
            runtimeFlagEvaluationSchema.safeParse({
                ...EVALUATION,
                scopeKind: 'org',
            }).success
        ).toBe(false)
        expect(
            runtimeFlagsEvaluationsSchema.safeParse({
                evaluations: [EVALUATION],
                generatedAt: '2026-01-01T00:00:00.000Z',
            }).success
        ).toBe(true)
    })

    it('declares the standard domain error codes', () => {
        expect(errorCodes(runtimeFlagsEvaluateContract)).toEqual(
            expect.arrayContaining([...STANDARD_ERROR_CODES])
        )
    })
})
