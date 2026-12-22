import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

import { call } from '@orpc/server'
import { Context, Effect } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import { SessionResolver } from '@deployer/shared/core/modules/auth/orpc/session-resolver/session-resolver'
import {
    AuthUtilsEmpty,
    type UserSession,
} from '@deployer/shared/core/modules/auth/utils/auth-utils'

import { ConnectorsService } from '../services/connectors.service'

import {
    CONNECTOR_READ_ROLES,
    CONNECTOR_WRITE_ROLES,
    ConnectorsController,
} from './connectors.controller'

const CONNECTOR_ID = '11111111-1111-4111-8111-111111111111'

const CONNECTOR = {
    id: CONNECTOR_ID,
    organizationId: 'org-a',
    projectId: null,
    name: 'Reporting',
    dialect: 'postgres' as const,
    host: 'db.internal',
    port: 5432,
    database: 'analytics',
    username: 'reader',
    sslMode: 'prefer' as const,
    options: {},
    hasSecret: true,
    status: 'untested' as const,
    lastTestedAt: null,
    lastTestResult: null,
    createdBy: 'user-1',
    updatedBy: null,
    rowVersion: 1,
    createdAt: '2026-12-16T10:00:00.000Z',
    updatedAt: '2026-12-16T10:00:00.000Z',
}

const CREATE_BODY = {
    name: 'Reporting',
    dialect: 'postgres' as const,
    host: 'db.internal',
    port: 5432,
    database: 'analytics',
    username: 'reader',
    password: 'top-secret',
    options: {},
}

const UPDATE_BODY = { rowVersion: 1, name: 'Reporting v2' }

const QUERY_RESULT = {
    columns: ['id'],
    rows: [{ id: 1 }],
    rowCount: 1,
    truncated: false,
    durationMs: 2,
    audit: {
        historyId: '33333333-3333-4333-8333-333333333333',
        actorId: 'user-1',
        createdAt: '2026-12-16T10:00:00.000Z',
    },
}

const TEST_RESULT = {
    connector: CONNECTOR,
    result: {
        status: 'ok' as const,
        reason: null,
        testedAt: '2026-12-16T10:00:00.000Z',
    },
}

function makeWorld(role: string | null) {
    const connectors = {
        list: vi.fn(() => Effect.succeed({ items: [CONNECTOR] })),
        get: vi.fn(() => Effect.succeed(CONNECTOR)),
        create: vi.fn(() => Effect.succeed(CONNECTOR)),
        update: vi.fn(() => Effect.succeed(CONNECTOR)),
        remove: vi.fn(() => Effect.succeed({ deleted: true as const })),
        test: vi.fn(() => Effect.succeed(TEST_RESULT)),
        query: vi.fn(() => Effect.succeed(QUERY_RESULT)),
        history: vi.fn(() => Effect.succeed({ items: [] })),
    }
    const session: UserSession | null =
        role === null
            ? null
            : ({
                  session: { id: 'session-1' },
                  user: {
                      id: 'user-1',
                      role,
                      name: 'Ada Lovelace',
                      email: 'ada@example.test',
                  },
              } as unknown as UserSession)
    const context = {
        request: new Request('http://bff.test/rpc'),
        auth: new AuthUtilsEmpty(),
        'effect/context': Context.make(SessionResolver, {
            resolve: () => Effect.succeed(session),
        }).pipe(Context.add(ConnectorsService, connectors as never)),
    }
    return { connectors, context }
}

const controller = new ConnectorsController()

type TestContext = Record<string, unknown>
type CallFn = (context: TestContext) => Promise<unknown>

const readCalls = [
    [
        'list',
        (context) =>
            call(
                controller.list(),
                { query: {} },
                { context: context as never }
            ),
    ],
    [
        'get',
        (context) =>
            call(
                controller.get(),
                { params: { id: CONNECTOR_ID } },
                { context: context as never }
            ),
    ],
    [
        'history',
        (context) =>
            call(
                controller.history(),
                { params: { id: CONNECTOR_ID }, query: { limit: 10 } },
                { context: context as never }
            ),
    ],
    [
        'query',
        (context) =>
            call(
                controller.query(),
                {
                    params: { id: CONNECTOR_ID },
                    body: { sql: 'SELECT 1' },
                },
                { context: context as never }
            ),
    ],
    [
        'test',
        (context) =>
            call(
                controller.test(),
                { params: { id: CONNECTOR_ID } },
                { context: context as never }
            ),
    ],
] as const satisfies readonly (readonly [string, CallFn])[]

const writeCalls = [
    [
        'create',
        (context) =>
            call(controller.create(), CREATE_BODY, {
                context: context as never,
            }),
    ],
    [
        'update',
        (context) =>
            call(
                controller.update(),
                { params: { id: CONNECTOR_ID }, body: UPDATE_BODY },
                { context: context as never }
            ),
    ],
    [
        'delete',
        (context) =>
            call(
                controller.delete(),
                { params: { id: CONNECTOR_ID }, query: {} },
                { context: context as never }
            ),
    ],
] as const satisfies readonly (readonly [string, CallFn])[]

describe('connectors BFF controller access policy', () => {
    it('declares the explicit read and write role ceilings', () => {
        expect(CONNECTOR_READ_ROLES).toEqual([
            'operator',
            'admin',
            'superAdmin',
        ])
        expect(CONNECTOR_WRITE_ROLES).toEqual(['admin', 'superAdmin'])
    })

    it('refuses anonymous callers with 401 on every procedure', async () => {
        const { connectors, context } = makeWorld(null)
        for (const [name, invoke] of [...readCalls, ...writeCalls]) {
            await expect(
                invoke(context),
                `${name} anonymous`
            ).rejects.toMatchObject({ code: 'UNAUTHORIZED' })
        }
        expect(connectors.list).not.toHaveBeenCalled()
        expect(connectors.create).not.toHaveBeenCalled()
    })

    it('refuses non-platform roles with 403 on every procedure', async () => {
        for (const role of ['viewer', 'user', 'member']) {
            const { connectors, context } = makeWorld(role)
            for (const [name, invoke] of [...readCalls, ...writeCalls]) {
                await expect(
                    invoke(context),
                    `${name} as ${role}`
                ).rejects.toMatchObject({ code: 'FORBIDDEN' })
            }
            expect(connectors.list).not.toHaveBeenCalled()
            expect(connectors.get).not.toHaveBeenCalled()
            expect(connectors.query).not.toHaveBeenCalled()
            expect(connectors.test).not.toHaveBeenCalled()
            expect(connectors.create).not.toHaveBeenCalled()
            expect(connectors.update).not.toHaveBeenCalled()
            expect(connectors.remove).not.toHaveBeenCalled()
        }
    })

    it('allows operators to read, test and query but forbids connector mutations', async () => {
        const { connectors, context } = makeWorld('operator')
        await expect(readCalls[0][1](context)).resolves.toEqual({
            items: [CONNECTOR],
        })
        await expect(readCalls[1][1](context)).resolves.toEqual(CONNECTOR)
        await expect(readCalls[2][1](context)).resolves.toEqual({
            items: [],
        })
        await expect(readCalls[3][1](context)).resolves.toEqual(QUERY_RESULT)
        await expect(readCalls[4][1](context)).resolves.toEqual(TEST_RESULT)
        expect(connectors.query).toHaveBeenCalledWith('user-1', CONNECTOR_ID, {
            sql: 'SELECT 1',
        })
        expect(connectors.test).toHaveBeenCalledWith('user-1', CONNECTOR_ID)
        for (const [name, invoke] of writeCalls) {
            await expect(
                invoke(context),
                `${name} as operator`
            ).rejects.toMatchObject({ code: 'FORBIDDEN' })
        }
        expect(connectors.create).not.toHaveBeenCalled()
        expect(connectors.update).not.toHaveBeenCalled()
        expect(connectors.remove).not.toHaveBeenCalled()
    })

    it('allows admins and superAdmins to mutate and forwards the authenticated actor id', async () => {
        for (const role of ['admin', 'superAdmin']) {
            const { connectors, context } = makeWorld(role)
            await expect(writeCalls[0][1](context)).resolves.toEqual(CONNECTOR)
            await expect(writeCalls[1][1](context)).resolves.toEqual(CONNECTOR)
            await expect(writeCalls[2][1](context)).resolves.toEqual({
                deleted: true,
            })
            expect(connectors.create).toHaveBeenCalledWith(
                'user-1',
                expect.objectContaining({
                    name: 'Reporting',
                    dialect: 'postgres',
                    password: 'top-secret',
                })
            )
            expect(connectors.update).toHaveBeenCalledWith(
                'user-1',
                CONNECTOR_ID,
                UPDATE_BODY
            )
            expect(connectors.remove).toHaveBeenCalledWith(
                'user-1',
                CONNECTOR_ID,
                {}
            )
        }
    })

    it('propagates typed refusals unchanged', async () => {
        const failure = {
            _tag: 'DatabaseConnectorNotFoundError',
            kind: 'not_found',
        }
        const { connectors, context } = makeWorld('admin')
        connectors.get.mockReturnValue(Effect.fail(failure) as never)
        const error = await readCalls[1][1](context).catch(
            (reason: unknown) => reason
        )
        expect(error).toBe(failure)
    })
})

describe('connectors controller declarations', () => {
    const source = readFileSync(
        fileURLToPath(new URL('./connectors.controller.ts', import.meta.url)),
        'utf8'
    )

    it('declares auth, platform role and exactly one access middleware per procedure', () => {
        expect(source.match(/\.use\(requireAuth\(\)\)/g)).toHaveLength(8)
        expect(source.match(/\.use\(accessDelegated\(/g)).toHaveLength(8)
        expect(source.match(/\.use\(requirePlatformRole\(/g)).toHaveLength(8)
        expect(source.match(/@Implement\(/g)).toHaveLength(8)
        expect(source).not.toMatch(
            /\.use\(access(?:Required|Deferred|Public)\b/
        )
        expect(source).toContain('CONNECTOR_READ_ROLES')
        expect(source).toContain('CONNECTOR_WRITE_ROLES')
    })
})
