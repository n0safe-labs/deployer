import { describe, expect, it } from 'vitest'

import {
    generateSdk,
    hashOpenApiDocument,
    SdkGenerationRefusalError,
} from './generate-client'

/** The smallest honest document: refs, enums, unions, records, a stream. */
const fixtureDoc = {
    openapi: '3.1.0',
    info: { title: 'Widgets', version: '1.0.0' },
    paths: {
        '/widgets/{widgetId}': {
            get: {
                operationId: 'widgets.get',
                parameters: [
                    {
                        name: 'widgetId',
                        in: 'path',
                        required: true,
                        schema: { type: 'string' },
                    },
                    {
                        name: 'verbose',
                        in: 'query',
                        schema: { type: 'boolean' },
                    },
                    {
                        name: 'tags',
                        in: 'query',
                        schema: {
                            type: 'array',
                            items: { type: 'string', enum: ['red', 'blue'] },
                        },
                    },
                ],
                responses: {
                    '200': {
                        description: 'ok',
                        content: {
                            'application/json': {
                                schema: {
                                    $ref: '#/components/schemas/Widget',
                                },
                            },
                        },
                    },
                },
            },
        },
        '/widgets': {
            post: {
                operationId: 'widgets.create',
                requestBody: {
                    required: true,
                    content: {
                        'application/json': {
                            schema: {
                                type: 'object',
                                required: ['name', 'kind'],
                                properties: {
                                    name: { type: 'string' },
                                    kind: {
                                        type: 'string',
                                        enum: ['small', 'large'],
                                    },
                                    parts: {
                                        type: 'array',
                                        items: {
                                            $ref: '#/components/schemas/Part',
                                        },
                                    },
                                    meta: {
                                        type: 'object',
                                        additionalProperties: {
                                            type: 'string',
                                        },
                                    },
                                    note: {
                                        anyOf: [
                                            { type: 'string' },
                                            { type: 'null' },
                                        ],
                                    },
                                    parentId: { type: ['string', 'null'] },
                                    pair: {
                                        type: 'array',
                                        prefixItems: [
                                            { type: 'string' },
                                            { type: 'integer' },
                                        ],
                                    },
                                    payload: {},
                                    scores: {
                                        type: 'object',
                                        additionalProperties: {},
                                    },
                                },
                            },
                        },
                    },
                },
                responses: {
                    '201': {
                        description: 'created',
                        content: {
                            'application/json': {
                                schema: {
                                    $ref: '#/components/schemas/Widget',
                                },
                            },
                        },
                    },
                },
            },
        },
        '/widgets/{widgetId}/events': {
            get: {
                operationId: 'widgets.events',
                parameters: [
                    {
                        name: 'widgetId',
                        in: 'path',
                        required: true,
                        schema: { type: 'string' },
                    },
                ],
                responses: {
                    '200': {
                        description: 'stream',
                        content: {
                            'text/event-stream': {
                                schema: {
                                    type: 'object',
                                    required: ['id', 'kind'],
                                    properties: {
                                        id: { type: 'string' },
                                        kind: {
                                            type: 'string',
                                            enum: ['ping', 'pong'],
                                        },
                                    },
                                },
                            },
                        },
                    },
                },
            },
        },
        '/widgets/{widgetId}/touch': {
            post: {
                operationId: 'widgets.touch',
                parameters: [
                    {
                        name: 'widgetId',
                        in: 'path',
                        required: true,
                        schema: { type: 'string' },
                    },
                ],
                responses: {
                    '200': {
                        description: 'ok',
                        content: {
                            'application/json': {
                                schema: {
                                    type: 'object',
                                    required: ['ok'],
                                    properties: { ok: { type: 'boolean' } },
                                },
                            },
                        },
                    },
                },
            },
        },
        '/widgets/{widgetId}/reset': {
            post: {
                operationId: 'widgets.reset',
                parameters: [
                    {
                        name: 'widgetId',
                        in: 'path',
                        required: true,
                        schema: { type: 'string' },
                    },
                ],
                requestBody: {
                    required: true,
                    content: {
                        'application/json': {
                            schema: { type: 'object', properties: {} },
                        },
                    },
                },
                responses: {
                    '200': {
                        description: 'ok',
                        content: {
                            'application/json': {
                                schema: {
                                    type: 'object',
                                    required: ['ok'],
                                    properties: { ok: { type: 'boolean' } },
                                },
                            },
                        },
                    },
                },
            },
        },
    },
    components: {
        schemas: {
            Widget: {
                type: 'object',
                required: ['id', 'variant'],
                properties: {
                    id: { type: 'string' },
                    variant: {
                        oneOf: [
                            {
                                type: 'object',
                                required: ['kind'],
                                properties: {
                                    kind: { const: 'round' },
                                    radius: { type: 'number' },
                                },
                            },
                            {
                                type: 'object',
                                required: ['kind'],
                                properties: {
                                    kind: { const: 'square' },
                                    side: { type: 'number' },
                                },
                            },
                        ],
                    },
                    children: {
                        type: 'array',
                        items: { $ref: '#/components/schemas/Widget' },
                    },
                },
            },
            Part: {
                type: 'object',
                required: ['sku'],
                properties: {
                    sku: { type: 'string' },
                    qty: { type: 'integer' },
                },
            },
        },
    },
}

function jsonResponse(schema: unknown): Record<string, unknown> {
    return {
        '200': {
            description: 'ok',
            content: { 'application/json': { schema } },
        },
    }
}

function docWithOperation(
    operationId: string,
    operation: Record<string, unknown>
): Record<string, unknown> {
    return {
        openapi: '3.1.0',
        info: { title: 't', version: '1' },
        paths: { '/things': { get: { operationId, ...operation } } },
    }
}

describe('generateSdk', () => {
    it('converts the fixture document into typed sources', () => {
        const generated = generateSdk(fixtureDoc)
        expect(generated.operationCount).toBe(5)
        expect(generated.refused).toEqual([])

        // Components: discriminated union, recursion, refs.
        expect(generated.typesSource).toContain('export interface Widget')
        expect(generated.typesSource).toContain('kind: "round"')
        expect(generated.typesSource).toContain('kind: "square"')
        expect(generated.typesSource).toContain('children?: Widget[]')
        expect(generated.typesSource).toContain('export interface Part')

        // Request shapes: enum union, record, nullable, tuple, unknown leafs.
        expect(generated.typesSource).toContain(
            'export interface WidgetsCreateRequest'
        )
        expect(generated.typesSource).toContain('"small" | "large"')
        expect(generated.typesSource).toContain(
            'meta?: { [key: string]: string }'
        )
        expect(generated.typesSource).toContain('note?: string | null')
        expect(generated.typesSource).toContain('parentId?: string | null')
        expect(generated.typesSource).toContain('pair?: [string, number]')
        expect(generated.typesSource).toContain('payload?: unknown')
        expect(generated.typesSource).toContain(
            'scores?: Record<string, unknown>'
        )
        expect(generated.typesSource).toContain('parts?: Part[]')

        // Query array of enums, and path params.
        expect(generated.typesSource).toContain('widgetId: string')
        expect(generated.typesSource).toContain('("red" | "blue")[]')

        // Empty-object body is a closed empty record, not a free-form bag.
        expect(generated.typesSource).toContain(
            'export interface WidgetsResetRequest'
        )
        expect(generated.typesSource).toContain('body: Record<string, never>')

        // Streaming event type.
        expect(generated.typesSource).toContain(
            'export type WidgetsEventsEvent'
        )
        expect(generated.typesSource).toContain('"ping" | "pong"')

        // Client: namespaced methods, typed returns, stream wiring.
        expect(generated.clientSource).toContain('get(input: WidgetsGetRequest')
        expect(generated.clientSource).toContain(
            'create(input: WidgetsCreateRequest'
        )
        expect(generated.clientSource).toContain(
            'AsyncIterable<WidgetsEventsEvent>'
        )
        expect(generated.clientSource).toContain(
            'this.stream<WidgetsEventsEvent>'
        )
        expect(generated.clientSource).toContain('fnv1a64:')
        expect(generated.clientSource).toContain('Refused operations: none.')
    })

    it('never emits the untyped escape hatch as a word', () => {
        const generated = generateSdk(fixtureDoc)
        expect(generated.typesSource).not.toMatch(/\bany\b/)
        expect(generated.clientSource).not.toMatch(/\bany\b/)
    })

    it('is deterministic across runs and key orderings', () => {
        const first = generateSdk(fixtureDoc)
        const second = generateSdk(fixtureDoc)
        expect(second.typesSource).toBe(first.typesSource)
        expect(second.clientSource).toBe(first.clientSource)

        const reversed = reverseKeys(fixtureDoc) as typeof fixtureDoc
        expect(hashOpenApiDocument(reversed)).toBe(
            hashOpenApiDocument(fixtureDoc)
        )
        const shuffled = generateSdk(reversed)
        expect(shuffled.typesSource).toBe(first.typesSource)
        expect(shuffled.clientSource).toBe(first.clientSource)
    })

    it('refuses an operation with no 2xx response schema, naming it', () => {
        const doc = docWithOperation('things.broken', {
            responses: {
                '404': {
                    description: 'nope',
                    content: {
                        'application/json': {
                            schema: { type: 'object', properties: {} },
                        },
                    },
                },
            },
        })
        expect(() => generateSdk(doc)).toThrowError(SdkGenerationRefusalError)
        expect(() => generateSdk(doc)).toThrowError(/things\.broken/)
        expect(() => generateSdk(doc)).toThrowError(/GET \/things/)
    })

    it('refuses a typeless root response schema', () => {
        const doc = docWithOperation('things.typeless', {
            responses: jsonResponse({}),
        })
        expect(() => generateSdk(doc)).toThrowError(/things\.typeless/)
        expect(() => generateSdk(doc)).toThrowError(/typeless/)
    })

    it('refuses a free-form root request body (additionalProperties: true)', () => {
        const doc = {
            openapi: '3.1.0',
            info: { title: 't', version: '1' },
            paths: {
                '/things': {
                    post: {
                        operationId: 'things.open',
                        requestBody: {
                            required: true,
                            content: {
                                'application/json': {
                                    schema: {
                                        type: 'object',
                                        additionalProperties: true,
                                    },
                                },
                            },
                        },
                        responses: jsonResponse({
                            type: 'object',
                            properties: { ok: { type: 'boolean' } },
                        }),
                    },
                },
            },
        }
        expect(() => generateSdk(doc)).toThrowError(/things\.open/)
        expect(() => generateSdk(doc)).toThrowError(/free-form/)
    })

    it('refuses a nested free-form bag field', () => {
        const doc = docWithOperation('things.nested', {
            responses: jsonResponse({
                type: 'object',
                properties: {
                    bag: { type: 'object', additionalProperties: true },
                },
            }),
        })
        expect(() => generateSdk(doc)).toThrowError(/things\.nested/)
        expect(() => generateSdk(doc)).toThrowError(
            /additionalProperties: true/
        )
    })

    it('refuses an unresolvable $ref', () => {
        const doc = docWithOperation('things.dangling', {
            responses: jsonResponse({
                $ref: '#/components/schemas/Missing',
            }),
        })
        expect(() => generateSdk(doc)).toThrowError(/things\.dangling/)
        expect(() => generateSdk(doc)).toThrowError(/unresolvable \$ref/)
    })

    it('refuses a streaming operation without an event schema', () => {
        const doc = docWithOperation('things.streamless', {
            responses: {
                '200': {
                    description: 'stream',
                    content: { 'text/event-stream': {} },
                },
            },
        })
        expect(() => generateSdk(doc)).toThrowError(/things\.streamless/)
    })

    it('refuses a required request body with no JSON schema', () => {
        const doc = {
            openapi: '3.1.0',
            info: { title: 't', version: '1' },
            paths: {
                '/things': {
                    post: {
                        operationId: 'things.bodiless',
                        requestBody: { required: true, content: {} },
                        responses: jsonResponse({
                            type: 'object',
                            properties: { ok: { type: 'boolean' } },
                        }),
                    },
                },
            },
        }
        expect(() => generateSdk(doc)).toThrowError(/things\.bodiless/)
    })

    it('with allowRefusals, emits the good operations and names the refused one', () => {
        const doc = {
            openapi: '3.1.0',
            info: { title: 't', version: '1' },
            paths: {
                '/good': {
                    get: {
                        operationId: 'things.good',
                        responses: jsonResponse({
                            type: 'object',
                            required: ['ok'],
                            properties: { ok: { type: 'boolean' } },
                        }),
                    },
                },
                '/bad': {
                    get: {
                        operationId: 'things.broken',
                        responses: jsonResponse({}),
                    },
                },
            },
        }
        const generated = generateSdk(doc, { allowRefusals: true })
        expect(generated.operationCount).toBe(1)
        expect(generated.refused).toHaveLength(1)
        expect(generated.refused[0]?.operationId).toBe('things.broken')
        expect(generated.typesSource).toContain('- things.broken')
        expect(generated.clientSource).toContain('things.good')
        expect(generated.clientSource).not.toContain(
            'procedure: "things.broken"'
        )
    })

    it('derives a deterministic name when operationId is missing', () => {
        const doc = {
            openapi: '3.1.0',
            info: { title: 't', version: '1' },
            paths: {
                '/gadgets/{id}': {
                    get: {
                        parameters: [
                            {
                                name: 'id',
                                in: 'path',
                                required: true,
                                schema: { type: 'string' },
                            },
                        ],
                        responses: jsonResponse({
                            type: 'object',
                            required: ['id'],
                            properties: { id: { type: 'string' } },
                        }),
                    },
                },
            },
        }
        const generated = generateSdk(doc)
        expect(generated.clientSource).toContain('gadgets.getId')
        expect(generated.typesSource).toContain('GadgetsGetIdResponse')
    })

    it('hashes documents independently of key order', () => {
        const a = { b: 1, a: { d: [1, 2], c: 'x' } }
        const b = { a: { c: 'x', d: [1, 2] }, b: 1 }
        expect(hashOpenApiDocument(a)).toBe(hashOpenApiDocument(b))
        expect(hashOpenApiDocument({ a: 1 })).not.toBe(
            hashOpenApiDocument({ a: 2 })
        )
    })
})

function reverseKeys(value: unknown): unknown {
    if (Array.isArray(value)) return value.map((item) => reverseKeys(item))
    if (typeof value === 'object' && value !== null) {
        const entries = Object.entries(
            value as Record<string, unknown>
        ).reverse()
        return Object.fromEntries(
            entries.map(([key, entry]) => [key, reverseKeys(entry)])
        )
    }
    return value
}
