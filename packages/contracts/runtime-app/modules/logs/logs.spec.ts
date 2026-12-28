import { OpenAPIGenerator } from '@orpc/openapi'
import { ZodToJsonSchemaConverter } from '@orpc/zod'
import { describe, expect, it } from 'vitest'

import { runtimeLogsContract } from './index'
import {
    runtimeLogLineSchema,
    runtimeLogsQueryContract,
    runtimeLogsStreamContract,
} from './logs'

const LOGS_PATH = '/v1/logs'
const STREAM_PATH = '/v1/logs/stream'

const LINE_FIELDS = [
    'id',
    'containerId',
    'containerName',
    'at',
    'stream',
    'level',
    'text',
]

const document = (await new OpenAPIGenerator({
    converters: [new ZodToJsonSchemaConverter()],
}).generate(runtimeLogsContract, {
    base: { info: { title: 'Deployer runtime', version: '1' } },
})) as unknown as Record<string, any>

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
    const content = operationAt(path).responses?.['200']?.content
    const schema = content?.['application/json']?.schema
    expect(schema).toBeDefined()
    return dereference(schema)
}

function responseContent(path: string, mediaType: string): Record<string, any> {
    const content = operationAt(path).responses?.['200']?.content?.[mediaType]
    expect(content).toBeDefined()
    return content
}

function queryParameter(name: string, path = LOGS_PATH): Record<string, any> {
    const parameters = operationAt(path).parameters as Record<string, any>[]
    const parameter = parameters.find((entry) => entry.name === name)
    if (parameter === undefined) {
        throw new Error(`query parameter '${name}' is missing`)
    }
    return parameter
}

/** One member of a `oneOf`, selected by the event name the SSE envelope carries. */
function eventMember(
    schema: Record<string, any>,
    event: string
): Record<string, any> {
    const container = Array.isArray(schema.oneOf) ? schema : dereference(schema)
    const members = container.oneOf
    expect(Array.isArray(members)).toBe(true)

    for (const member of members as Record<string, any>[]) {
        const candidate = dereference(member)
        if (candidate.properties?.event?.const === event) {
            return candidate
        }
    }

    throw new Error(`stream member '${event}' is missing`)
}

function firstInputSchema(definition: unknown): Record<string, any> {
    const schema = (definition as Record<string, any>).inputSchemas?.[0]
    expect(schema).toBeDefined()
    return schema
}

/** Every enum member declared anywhere in a schema; the walk does not care where. */
function collectEnums(value: unknown, found: string[] = []): string[] {
    if (Array.isArray(value)) {
        for (const item of value) {
            collectEnums(item, found)
        }
        return found
    }

    if (value !== null && typeof value === 'object') {
        const schema = value as Record<string, any>
        if (Array.isArray(schema.enum)) {
            found.push(...schema.enum)
        }
        for (const child of Object.values(schema)) {
            collectEnums(child, found)
        }
    }

    return found
}

describe('runtime logs contract', () => {
    it('serves the logs read on /v1/logs', () => {
        expect(document.paths?.[LOGS_PATH]?.get).toBeDefined()
    })

    it('documents the tail limit and the optional window start', () => {
        expect(queryParameter('limit')).toMatchObject({
            in: 'query',
            schema: {
                type: 'integer',
                minimum: 1,
                maximum: 2_000,
                default: 300,
            },
        })

        expect(queryParameter('since')).toMatchObject({ in: 'query' })
        expect(queryParameter('since').required).not.toBe(true)
    })

    it('never documents a deployment parameter the token already fixes', () => {
        const parameters = operationAt(LOGS_PATH).parameters as Record<
            string,
            any
        >[]

        expect(parameters.map((parameter) => parameter.name)).not.toContain(
            'deploymentId'
        )
    })

    it('documents the page as lines plus a truncation flag', () => {
        const schema = responseSchema(LOGS_PATH)

        expect(Object.keys(schema.properties).sort()).toEqual([
            'lines',
            'truncated',
        ])
        expect((schema.required ?? []).sort()).toEqual(['lines', 'truncated'])
    })

    it('documents every log line field as required', () => {
        const items = dereference(
            responseSchema(LOGS_PATH).properties.lines.items
        )

        expect(Object.keys(items.properties).sort()).toEqual(
            [...LINE_FIELDS].sort()
        )
        expect((items.required ?? []).sort()).toEqual([...LINE_FIELDS].sort())
    })

    it('documents the stream and level enums the BFF renders', () => {
        const items = dereference(
            responseSchema(LOGS_PATH).properties.lines.items
        )
        const enums = collectEnums(items)

        expect(enums).toEqual(expect.arrayContaining(['stdout', 'stderr']))
        expect(enums).toEqual(expect.arrayContaining(['info', 'warn', 'error']))
        expect(enums).toHaveLength(5)
    })

    it('coerces the query, defaults the limit and rejects it out of range', async () => {
        const standardSchema = firstInputSchema(
            runtimeLogsQueryContract['~orpc']
        )['~standard']

        const coerced = await standardSchema.validate({
            query: { limit: '10' },
        })
        expect(coerced.issues).toBeUndefined()
        expect(coerced.value.query.limit).toBe(10)

        expect(
            (await standardSchema.validate({ query: {} })).value.query.limit
        ).toBe(300)
        expect(
            (await standardSchema.validate({ query: { limit: 0 } })).issues
        ).toBeDefined()
        expect(
            (await standardSchema.validate({ query: { limit: 2_001 } })).issues
        ).toBeDefined()
    })

    it('coerces an ISO string to the window start date', async () => {
        const standardSchema = firstInputSchema(
            runtimeLogsQueryContract['~orpc']
        )['~standard']

        const result = await standardSchema.validate({
            query: { since: '2026-01-01T00:00:00.000Z' },
        })

        expect(result.issues).toBeUndefined()
        expect(result.value.query.since).toBeInstanceOf(Date)
    })

    it('serves the followed stream as a GET on /v1/logs/stream', () => {
        expect(document.paths?.[STREAM_PATH]?.get).toBeDefined()
    })

    it('documents the stream tail window and the optional window start', () => {
        expect(queryParameter('tail', STREAM_PATH)).toMatchObject({
            in: 'query',
            schema: {
                type: 'integer',
                minimum: 0,
                maximum: 2_000,
                default: 200,
            },
        })

        expect(queryParameter('since', STREAM_PATH)).toMatchObject({
            in: 'query',
        })
        expect(queryParameter('since', STREAM_PATH).required).not.toBe(true)
    })

    it('never documents a deployment parameter on the stream the token already fixes', () => {
        const parameters = (operationAt(STREAM_PATH).parameters ??
            []) as Record<string, any>[]

        expect(parameters.map((parameter) => parameter.name)).not.toContain(
            'deploymentId'
        )
    })

    it('answers the stream as text/event-stream of log lines', () => {
        const schema = dereference(
            responseContent(STREAM_PATH, 'text/event-stream').schema
        )
        const message = eventMember(schema, 'message')
        const line = dereference(message.properties.data)

        expect(Object.keys(line.properties).sort()).toEqual(
            [...LINE_FIELDS].sort()
        )
        expect((line.required ?? []).sort()).toEqual([...LINE_FIELDS].sort())
    })

    it('coerces the stream query, defaults the tail and rejects it out of range', async () => {
        const standardSchema = firstInputSchema(
            runtimeLogsStreamContract['~orpc']
        )['~standard']

        const coerced = await standardSchema.validate({ query: { tail: '0' } })
        expect(coerced.issues).toBeUndefined()
        expect(coerced.value.query.tail).toBe(0)

        expect(
            (await standardSchema.validate({ query: {} })).value.query.tail
        ).toBe(200)
        expect(
            (await standardSchema.validate({ query: { tail: -1 } })).issues
        ).toBeDefined()
        expect(
            (await standardSchema.validate({ query: { tail: 2_001 } })).issues
        ).toBeDefined()
    })

    it('coerces an ISO string to the stream window start date', async () => {
        const standardSchema = firstInputSchema(
            runtimeLogsStreamContract['~orpc']
        )['~standard']

        const result = await standardSchema.validate({
            query: { since: '2026-01-01T00:00:00.000Z' },
        })

        expect(result.issues).toBeUndefined()
        expect(result.value.query.since).toBeInstanceOf(Date)
    })

    it('rejects a log level outside the shared vocabulary', () => {
        const line = {
            id: 'container:1',
            containerId: 'container',
            containerName: 'worker.1',
            at: '2026-01-01T00:00:00.000Z',
            stream: 'stdout',
            level: 'info',
            text: 'ready',
        }

        expect(runtimeLogLineSchema.safeParse(line).success).toBe(true)
        expect(
            runtimeLogLineSchema.safeParse({ ...line, level: 'debug' }).success
        ).toBe(false)
    })
})
