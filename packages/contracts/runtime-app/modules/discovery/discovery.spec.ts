import { oc } from '@orpc/contract'
import { OpenAPIGenerator } from '@orpc/openapi'
import { ZodToJsonSchemaConverter } from '@orpc/zod'
import { describe, expect, it } from 'vitest'

import { runtimeListServicesContract } from './list'
import { runtimeResolveContract } from './resolve'
import { runtimeServiceSchema } from './service'

const SERVICE_FIELDS = [
    'name',
    'endpoint',
    'healthy',
    'replicas',
    'deploymentId',
]

const RESOLVE_PATH = '/v1/discovery/services/{name}'
const LIST_PATH = '/v1/discovery/services'

const document = (await new OpenAPIGenerator({
    converters: [new ZodToJsonSchemaConverter()],
}).generate(
    oc.router({
        resolve: runtimeResolveContract,
        list: runtimeListServicesContract,
    }),
    { base: { info: { title: 'Deployer runtime', version: '1' } } }
)) as unknown as Record<string, any>

/**
 * Follows exactly one local `$ref`. Component names are an implementation
 * detail, so the assertions never name them.
 */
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
    const operation = operationAt(path)
    const content = operation.responses?.['200']?.content
    const schema = content?.['application/json']?.schema
    expect(schema).toBeDefined()
    return dereference(schema)
}

function firstInputSchema(definition: unknown): Record<string, any> {
    const schema = (definition as Record<string, any>).inputSchemas?.[0]
    expect(schema).toBeDefined()
    return schema
}

describe('runtime discovery contract', () => {
    it('serves the resolve read with a required name path parameter', () => {
        const parameters = operationAt(RESOLVE_PATH).parameters as Record<
            string,
            any
        >[]

        expect(
            parameters.find((parameter) => parameter.name === 'name')
        ).toMatchObject({ in: 'path', required: true })
    })

    it('serves the list read on the collection path', () => {
        expect(document.paths?.[LIST_PATH]?.get).toBeDefined()
    })

    it('documents every service field as required on resolve', () => {
        const schema = responseSchema(RESOLVE_PATH)

        expect(Object.keys(schema.properties).sort()).toEqual(
            [...SERVICE_FIELDS].sort()
        )
        expect((schema.required ?? []).sort()).toEqual(
            [...SERVICE_FIELDS].sort()
        )
    })

    it('documents the list as an array of full service rows', () => {
        const schema = responseSchema(LIST_PATH)
        const services = schema.properties.services

        expect(services.type).toBe('array')
        expect(
            Object.keys(dereference(services.items).properties).sort()
        ).toEqual([...SERVICE_FIELDS].sort())
    })

    it('rejects an empty service name before it reaches the resolver', () => {
        const inputSchema = firstInputSchema(runtimeResolveContract['~orpc'])
        const standardSchema = inputSchema['~standard']

        expect(
            standardSchema.validate({ params: { name: '' } }).issues
        ).toBeDefined()
        expect(
            standardSchema.validate({ params: { name: 'worker' } }).issues
        ).toBeUndefined()
    })

    it('accepts a service row and rejects a negative replica count', () => {
        const row = {
            name: 'worker',
            endpoint: 'http://worker:3000',
            healthy: true,
            replicas: 3,
            deploymentId: null,
        }

        expect(runtimeServiceSchema.safeParse(row).success).toBe(true)
        expect(
            runtimeServiceSchema.safeParse({ ...row, replicas: -1 }).success
        ).toBe(false)
    })
})
