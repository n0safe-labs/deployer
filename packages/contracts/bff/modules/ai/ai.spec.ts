import { describe, expect, it } from 'vitest'

import {
    aiControlContract,
    aiStatusContract,
    aiSuggestInputSchema,
    aiUsageContract,
} from './ai'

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
        | StandardSchemaLike
        | undefined
    if (schema === undefined) {
        throw new Error('the contract declares no input schema')
    }
    return schema
}

/**
 * The three query-only GETs are built from `.list()`, not `.read()`.
 *
 * `.read()` injects a required CRUD `params.id` that these paths never declare;
 * the OpenAPI codec sent `params: undefined` and the request failed with 400
 * before the handler ran. They must accept both the codec's empty envelope and
 * the detailed query envelope.
 */
describe('AI query-only GET contracts', () => {
    const zeroInputGets: { name: string; contract: BuiltContract }[] = [
        {
            name: 'aiStatusContract GET /ai/status',
            contract: aiStatusContract,
        },
        {
            name: 'aiControlContract GET /ai/control',
            contract: aiControlContract,
        },
    ]

    for (const { name, contract } of zeroInputGets) {
        it(`${name} accepts empty requests without required params`, async () => {
            const schema = contractInputSchema(contract)
            for (const input of [{}, { query: {} }]) {
                const result = await schema['~standard'].validate(input)
                expect(result).not.toHaveProperty('issues')
            }
        })
    }

    it('aiUsageContract GET /ai/usage accepts empty requests and query defaults', async () => {
        const schema = contractInputSchema(aiUsageContract)

        expect(
            await schema['~standard'].validate({})
        ).not.toHaveProperty('issues')

        const emptyQuery = await schema['~standard'].validate({ query: {} })
        expect(emptyQuery).not.toHaveProperty('issues')
        expect(emptyQuery).toMatchObject({ value: { query: { limit: 50 } } })

        const explicitLimit = await schema['~standard'].validate({
            query: { limit: 50 },
        })
        expect(explicitLimit).not.toHaveProperty('issues')
        expect(explicitLimit).toMatchObject({
            value: { query: { limit: 50 } },
        })

        const queryStringLimit = await schema['~standard'].validate({
            query: { limit: '50' },
        })
        expect(queryStringLimit).not.toHaveProperty('issues')
        expect(queryStringLimit).toMatchObject({
            value: { query: { limit: 50 } },
        })
    })

    it('aiUsageContract GET /ai/usage rejects invalid query values', async () => {
        const schema = contractInputSchema(aiUsageContract)

        expect(
            await schema['~standard'].validate({ query: { limit: 0 } })
        ).toHaveProperty('issues')
        expect(
            await schema['~standard'].validate({
                query: { since: 'not-a-date' },
            })
        ).toHaveProperty('issues')
    })
})

/**
 * The three request shapes, as the contract enforces them.
 *
 * A client is not a validator: these refinements are what stops "summarize this
 * incident" from arriving with a release id, and what keeps the server from
 * having to choose between two references. The service re-checks the shape, but
 * a bad request should never reach it.
 */
describe('the AI suggest input', () => {
    it('accepts an incident summary with only an incident', () => {
        const result = aiSuggestInputSchema.safeParse({
            kind: 'incident_summary',
            incidentId: 'service:1@1700000000000',
            question: 'What happened?',
        })
        expect(result.success).toBe(true)
    })

    it('rejects an incident summary without an incident', () => {
        const result = aiSuggestInputSchema.safeParse({
            kind: 'incident_summary',
        })
        expect(result.success).toBe(false)
    })

    it('rejects an incident summary that also names a release', () => {
        const result = aiSuggestInputSchema.safeParse({
            kind: 'incident_summary',
            incidentId: 'service:1@1700000000000',
            releaseId: '11111111-1111-4111-8111-111111111111',
        })
        expect(result.success).toBe(false)
    })

    it('accepts a failure explanation by release', () => {
        expect(
            aiSuggestInputSchema.safeParse({
                kind: 'failure_explanation',
                releaseId: '11111111-1111-4111-8111-111111111111',
            }).success
        ).toBe(true)
    })

    it('accepts a failure explanation by excerpt', () => {
        expect(
            aiSuggestInputSchema.safeParse({
                kind: 'failure_explanation',
                logExcerpt: 'line 1\nline 2',
            }).success
        ).toBe(true)
    })

    it('rejects a failure explanation with both or neither reference', () => {
        expect(
            aiSuggestInputSchema.safeParse({
                kind: 'failure_explanation',
                releaseId: '11111111-1111-4111-8111-111111111111',
                logExcerpt: 'line',
            }).success
        ).toBe(false)
        expect(
            aiSuggestInputSchema.safeParse({
                kind: 'failure_explanation',
            }).success
        ).toBe(false)
    })

    it('requires exactly one reference for a runbook step', () => {
        expect(
            aiSuggestInputSchema.safeParse({
                kind: 'runbook_step',
                incidentId: 'service:1@1700000000000',
            }).success
        ).toBe(true)
        expect(
            aiSuggestInputSchema.safeParse({
                kind: 'runbook_step',
                incidentId: 'service:1@1700000000000',
                releaseId: '11111111-1111-4111-8111-111111111111',
            }).success
        ).toBe(false)
        expect(
            aiSuggestInputSchema.safeParse({ kind: 'runbook_step' }).success
        ).toBe(false)
    })

    it('bounds the question and the excerpt', () => {
        expect(
            aiSuggestInputSchema.safeParse({
                kind: 'incident_summary',
                incidentId: 'service:1@1700000000000',
                question: 'x'.repeat(2_001),
            }).success
        ).toBe(false)
        expect(
            aiSuggestInputSchema.safeParse({
                kind: 'failure_explanation',
                logExcerpt: 'x'.repeat(12_001),
            }).success
        ).toBe(false)
    })
})
