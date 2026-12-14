import { describe, expect, expectTypeOf, it } from 'vitest'
import z from 'zod/v4'

import { RouteBuilder } from '@deployer/orpc-utils/builder/core/route-builder'
import { ZodPluginTransformer } from '@deployer/orpc-utils/builder/plugin/zod'
import type { InferSchemaInput } from '@deployer/orpc-utils/types/types'

/**
 * An EMPTY part is not an UNDECLARED part.
 *
 * The builder used to infer "nothing was declared" from the schema shape, so
 * `.input((b) => b.query(z.object({})))` collapsed to the raw body
 * (`z.undefined()`) and the OpenAPI codec's `{}` was rejected with
 * "expected undefined, received object". The accessors now brand the part they
 * were given and the builder carries a runtime flag, so a deliberate empty
 * object survives into the envelope.
 */

interface BuiltContract {
    '~orpc': { inputSchemas?: readonly unknown[] }
}

/** The schema the running handler validates with — not a local copy. */
function contractInputSchema(contract: BuiltContract): z.ZodType {
    const schema = contract['~orpc'].inputSchemas?.[0]
    if (schema === undefined) {
        throw new Error('the contract declares no input schema')
    }
    return schema as z.ZodType
}

/** The built envelope, asserted to be a Zod object (never `z.undefined()`). */
function contractEnvelope(contract: BuiltContract): z.ZodObject {
    const schema = contractInputSchema(contract)
    const shape = (schema as unknown as { shape?: unknown }).shape
    if (shape === undefined) {
        throw new Error('the built input is not a Zod object envelope')
    }
    return schema as z.ZodObject
}

function zodRoute(method: 'GET' | 'POST' | 'PUT' | 'PATCH') {
    return new RouteBuilder({ use: new ZodPluginTransformer(), method })
}

describe('declared empty input parts', () => {
    it('keeps a declared empty query in the built envelope', () => {
        const contract = zodRoute('GET')
            .input((b) => b.query(z.object({})))
            .build()

        const input = contractEnvelope(contract)
        expect(input.shape).toHaveProperty('query')
        expect(input.safeParse({}).success).toBe(true)

        // A built envelope keeps the detailed input structure (runtime brand).
        const openapiMeta = (
            contract as unknown as {
                '~orpc': { meta: Record<string, unknown> }
            }
        )['~orpc'].meta['~openapi']
        expect(openapiMeta).toMatchObject({ inputStructure: 'detailed' })

        type Input = InferSchemaInput<
            NonNullable<
                NonNullable<(typeof contract)['~orpc']['inputSchemas']>[0]
            >
        >
        expectTypeOf<Input>().not.toEqualTypeOf<undefined>()
    })

    it('keeps declared empty params in the built envelope', () => {
        const contract = zodRoute('GET')
            .input((b) => b.params(z.object({})))
            .build()

        const input = contractEnvelope(contract)
        expect(input.shape).toHaveProperty('params')
        expect(input.safeParse({}).success).toBe(true)
    })

    it('keeps declared empty headers in the built envelope', () => {
        const contract = zodRoute('GET')
            .input((b) => b.headers(z.object({})))
            .build()

        const input = contractEnvelope(contract)
        expect(input.shape).toHaveProperty('headers')
        expect(input.safeParse({}).success).toBe(true)
    })

    it('keeps the direct-body shortcut for a non-empty body', () => {
        const bodySchema = z.object({ ok: z.boolean() })
        const contract = zodRoute('POST')
            .input((b) => b.body(bodySchema))
            .build()

        const input = contractInputSchema(contract)
        expect(input).toBe(bodySchema)
        expect(input.safeParse({ ok: true }).success).toBe(true)
        expect(input.safeParse({ body: { ok: true } }).success).toBe(false)
    })

    it('leaves a callback returning a plain schema unchanged', () => {
        const schema = z.object({ ok: z.boolean() })
        const contract = zodRoute('POST')
            .input(() => schema)
            .build()

        expect(contractInputSchema(contract)).toBe(schema)
    })

    it('leaves a direct input schema unchanged', () => {
        const schema = z.object({ ok: z.boolean() })
        const contract = zodRoute('POST').input(schema).build()

        expect(contractInputSchema(contract)).toBe(schema)
    })

    it('keeps the envelope for a non-empty query', () => {
        const contract = zodRoute('GET')
            .input((b) => b.query(z.object({ limit: z.coerce.number() })))
            .build()

        const input = contractEnvelope(contract)
        expect(input.shape).toHaveProperty('query')
        expect(input.safeParse({ query: { limit: '10' } }).success).toBe(true)
        // Not collapsed to the raw body: the envelope key is required.
        expect(input.safeParse({ limit: '10' }).success).toBe(false)
    })

    it('keeps a declared empty query when the input is re-chained', () => {
        const contract = zodRoute('POST')
            .input((b) => b.query(z.object({})))
            .input((b) => b.body(z.object({ ok: z.boolean() })))
            .build()

        const input = contractEnvelope(contract)
        expect(input.shape).toHaveProperty('query')
        expect(input.shape).toHaveProperty('body')
        expect(input.safeParse({ body: { ok: true } }).success).toBe(true)
        expect(input.safeParse({ query: {}, body: { ok: true } }).success).toBe(
            true
        )
    })
})
