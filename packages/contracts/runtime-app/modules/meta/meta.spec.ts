import { oc } from '@orpc/contract'
import { OpenAPIGenerator } from '@orpc/openapi'
import { ZodToJsonSchemaConverter } from '@orpc/zod'
import { describe, expect, it } from 'vitest'

import { runtimeInfoContract } from './info'
import { runtimeInfoSchema, runtimeProtocolVersionSchema } from './protocol'
import { runtimeWhoamiContract } from './whoami'

const openApiDocument = await new OpenAPIGenerator({
    converters: [new ZodToJsonSchemaConverter()],
}).generate(
    oc.router({
        info: runtimeInfoContract,
        whoami: runtimeWhoamiContract,
    }),
    { base: { info: { title: 'Deployer runtime', version: '1' } } }
)

function asRecord(value: unknown): Record<string, any> | undefined {
    if (typeof value !== 'object' || value === null) {
        return undefined
    }
    return value as Record<string, any>
}

function getPath(root: unknown, ...keys: string[]): unknown {
    return keys.reduce<unknown>((value, key) => asRecord(value)?.[key], root)
}

function getOperation(doc: unknown, path: string): Record<string, any> {
    const operation = asRecord(getPath(doc, 'paths', path, 'get'))
    expect(operation, `GET ${path} must be in the document`).toBeDefined()
    if (operation === undefined) {
        throw new Error(`GET ${path} is missing from the document`)
    }
    return operation
}

/**
 * Follow one `$ref` into the components block.
 *
 * The converter currently inlines object schemas, but a future version may emit
 * a reference instead. Following it keeps the assertions about the SHAPE, not
 * about where in the document the converter chose to put it.
 */
function resolveSchema(doc: unknown, schema: unknown): Record<string, any> {
    const record = asRecord(schema)
    if (record === undefined) {
        throw new Error('the operation declares no JSON response schema')
    }
    const ref = record.$ref
    const prefix = '#/components/schemas/'
    if (typeof ref !== 'string' || !ref.startsWith(prefix)) {
        return record
    }
    const resolved = asRecord(
        getPath(doc, 'components', 'schemas', ref.slice(prefix.length))
    )
    return resolved ?? record
}

function responseSchema(doc: unknown, path: string): Record<string, any> {
    const operation = getOperation(doc, path)
    const schema = getPath(
        operation,
        'responses',
        '200',
        'content',
        'application/json',
        'schema'
    )
    return resolveSchema(doc, schema)
}

function expectRequiredProperties(
    schema: Record<string, any>,
    names: readonly string[]
): void {
    const properties = asRecord(schema.properties)
    expect(properties).toBeDefined()
    for (const name of names) {
        expect(properties).toHaveProperty(name)
    }
    expect(schema.required).toEqual(expect.arrayContaining([...names]))
}

describe('runtime meta OpenAPI document', () => {
    it('mounts both procedures as GETs', () => {
        expect(getOperation(openApiDocument, '/v1/meta')).toBeDefined()
        expect(getOperation(openApiDocument, '/v1/meta/whoami')).toBeDefined()
    })

    it('documents the info response with the full negotiated range', () => {
        const schema = responseSchema(openApiDocument, '/v1/meta')
        expectRequiredProperties(schema, [
            'protocolVersion',
            'minProtocolVersion',
            'maxProtocolVersion',
            'features',
        ])
    })

    it('documents the whoami response with the full workload identity', () => {
        const schema = responseSchema(openApiDocument, '/v1/meta/whoami')
        expectRequiredProperties(schema, [
            'workloadId',
            'serviceId',
            'deploymentId',
            'projectId',
            'environment',
            'node',
            'scopes',
            'protocolVersion',
        ])
        expect(schema.properties).toMatchObject({
            features: expect.anything(),
            effectivePolicy: expect.anything(),
            quota: expect.anything(),
        })
        expect(schema.required).not.toEqual(
            expect.arrayContaining(['features', 'effectivePolicy', 'quota'])
        )
    })
})

type ValidateFn = (
    input: unknown
) => Promise<{ issues?: unknown }> | { issues?: unknown }

interface StandardSchemaLike {
    '~standard': { validate: ValidateFn }
}

interface BuiltContract {
    '~orpc': { inputSchemas?: readonly unknown[] }
}

/** The schema the running handler validates with — not a local copy. */
function contractInputSchema(contract: BuiltContract): StandardSchemaLike {
    const schema = contract['~orpc'].inputSchemas?.[0] as
        StandardSchemaLike | undefined
    if (schema === undefined) {
        throw new Error('the contract declares no input schema')
    }
    return schema
}

const zeroInputGets = [
    ['info', runtimeInfoContract],
    ['whoami', runtimeWhoamiContract],
] as const

describe('runtime meta zero-input GETs', () => {
    for (const [name, contract] of zeroInputGets) {
        it(`${name} accepts the empty object the OpenAPI codec sends`, async () => {
            const schema = contractInputSchema(contract)
            const result = await schema['~standard'].validate({})
            expect(result).not.toHaveProperty('issues')
        })
    }
})

describe('runtime protocol version', () => {
    it('accepts version 1 and rejects anything else', () => {
        expect(runtimeProtocolVersionSchema.parse(1)).toBe(1)
        expect(() => runtimeProtocolVersionSchema.parse(2)).toThrow()
    })

    it('rejects an info document that advertises an unknown version', () => {
        expect(() =>
            runtimeInfoSchema.parse({
                protocolVersion: 2,
                minProtocolVersion: 1,
                maxProtocolVersion: 1,
                features: ['identity'],
            })
        ).toThrow()
    })
})
