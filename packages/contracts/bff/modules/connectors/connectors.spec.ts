import { describe, expect, it } from 'vitest'

import {
    connectorsConnectorSchema,
    connectorsContract,
    connectorsCreateSchema,
    connectorsHistoryContract,
    connectorsHistoryQuerySchema,
    connectorsListContract,
    connectorsListQuerySchema,
    connectorsQueryContract,
    connectorsQueryInputSchema,
    connectorsUpdateSchema,
} from './connectors'

type ValidateFn = (
    input: unknown
) =>
    | Promise<{ issues?: unknown; value?: unknown }>
    | { issues?: unknown; value?: unknown }

interface StandardSchemaLike {
    '~standard': { validate: ValidateFn }
}

interface BuiltContract {
    '~orpc': { inputSchemas?: readonly unknown[] }
}

function inputSchema(contract: BuiltContract): StandardSchemaLike {
    const schema = contract['~orpc'].inputSchemas?.[0] as
        StandardSchemaLike | undefined
    if (schema === undefined) throw new Error('no input schema')
    return schema
}

const CONNECTOR_ID = '11111111-1111-4111-8111-111111111111'

describe('bff connectors contract', () => {
    it('mounts the dedicated /connectors namespace procedures', () => {
        expect(Object.keys(connectorsContract)).toEqual([
            'list',
            'get',
            'create',
            'update',
            'delete',
            'test',
            'query',
            'history',
        ])
        expect(connectorsContract.list['~orpc']).toBeDefined()
        expect(connectorsContract.query['~orpc'].errorMap).toBeDefined()
    })

    it('validates list/get/history/delete query and params shapes', async () => {
        const list = await inputSchema(connectorsListContract)[
            '~standard'
        ].validate({ query: {} })
        expect(list).not.toHaveProperty('issues')
        expect(connectorsListQuerySchema.parse({})).toEqual({})

        const history = await inputSchema(connectorsHistoryContract)[
            '~standard'
        ].validate({ params: { id: CONNECTOR_ID }, query: {} })
        expect(history).not.toHaveProperty('issues')
        expect(connectorsHistoryQuerySchema.parse({}).limit).toBe(50)
        expect(
            connectorsHistoryQuerySchema.safeParse({ limit: 201 }).success
        ).toBe(false)
    })

    it('accepts postgresql spelling on create and normalizes only via the server rules', () => {
        const parsed = connectorsCreateSchema.parse({
            name: 'reporting',
            dialect: 'postgresql',
            host: 'db.internal',
            port: 5432,
            database: 'analytics',
            username: 'reader',
            password: 'secret-value',
            sslMode: 'require',
        })
        expect(parsed.dialect).toBe('postgresql')
        expect(parsed.password).toBe('secret-value')
        expect(parsed.options).toEqual({})
        expect(
            connectorsCreateSchema.safeParse({
                name: 'bad',
                dialect: 'oracle',
                database: 'x',
            }).success
        ).toBe(false)
    })

    it('keeps the credential write-only on every read and response schema', () => {
        const keys = Object.keys(connectorsConnectorSchema.shape)
        expect(keys).toContain('hasSecret')
        expect(keys).not.toContain('password')
        expect(keys).not.toContain('passwordSealed')
        expect(keys).not.toContain('secret')

        const parsed = connectorsConnectorSchema.parse({
            id: CONNECTOR_ID,
            organizationId: 'org-1',
            projectId: null,
            name: 'reporting',
            dialect: 'postgres',
            host: 'db.internal',
            port: 5432,
            database: 'analytics',
            username: 'reader',
            sslMode: 'require',
            options: {},
            hasSecret: true,
            password: 'should-not-appear',
            passwordSealed: 'should-not-appear',
            status: 'untested',
            lastTestedAt: null,
            lastTestResult: null,
            createdBy: 'user-1',
            updatedBy: null,
            rowVersion: 1,
            createdAt: '2026-12-16T00:00:00.000Z',
            updatedAt: '2026-12-16T00:00:00.000Z',
        })
        expect(parsed).not.toHaveProperty('password')
        expect(parsed).not.toHaveProperty('passwordSealed')
        expect(parsed.hasSecret).toBe(true)
    })

    it('requires rowVersion on update and caps query rows, time and statement length', () => {
        expect(
            connectorsUpdateSchema.safeParse({ name: 'rename' }).success
        ).toBe(false)
        expect(
            connectorsUpdateSchema.safeParse({ rowVersion: 1, name: 'ok' })
                .success
        ).toBe(true)

        expect(
            connectorsQueryInputSchema.safeParse({ sql: 'SELECT 1' }).success
        ).toBe(true)
        expect(
            connectorsQueryInputSchema.safeParse({
                sql: 'SELECT 1',
                maxRows: 201,
            }).success
        ).toBe(false)
        expect(
            connectorsQueryInputSchema.safeParse({
                sql: 'SELECT 1',
                timeoutMs: 5001,
            }).success
        ).toBe(false)
        expect(
            connectorsQueryInputSchema.safeParse({
                sql: `SELECT '${'x'.repeat(16_384)}'`,
            }).success
        ).toBe(false)
        expect(
            connectorsQueryContract['~orpc'].inputSchemas?.length
        ).toBeGreaterThan(0)
    })

    it('declares standard error contracts on mutating and querying procedures', () => {
        for (const procedure of [
            connectorsContract.create,
            connectorsContract.update,
            connectorsContract.delete,
            connectorsContract.test,
            connectorsContract.query,
            connectorsContract.history,
        ]) {
            expect(procedure['~orpc'].errorMap).toBeDefined()
        }
    })
})
