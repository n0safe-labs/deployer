import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

import { call } from '@orpc/server'
import { Context, Effect } from 'effect'
import { describe, expect, it } from 'vitest'

import { SessionResolver } from '@deployer/shared/core/modules/auth/orpc/session-resolver/session-resolver'
import {
    AuthUtilsEmpty,
    type UserSession,
} from '@deployer/shared/core/modules/auth/utils/auth-utils'

import {
    AUDIT_STREAM_READ_ROLES,
    AUDIT_STREAM_WRITE_ROLES,
    AuditStreamController,
} from './audit-stream.controller'

const ID = '11111111-1111-4111-8111-111111111111'

function makeContext(role: string | null) {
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
    return {
        request: new Request('http://bff.test/rpc'),
        auth: new AuthUtilsEmpty(),
        'effect/context': Context.make(SessionResolver, {
            resolve: () => Effect.succeed(session),
        }),
    }
}

const controller = new AuditStreamController()

const allCalls: readonly (readonly [
    string,
    (context: unknown) => Promise<unknown>,
])[] = [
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
                { params: { id: ID } },
                { context: context as never }
            ),
    ],
    [
        'create',
        (context) =>
            call(
                controller.create(),
                {
                    name: 'Splunk',
                    kind: 'splunk_hec',
                    endpoint: 'https://93.184.216.34:8088',
                },
                { context: context as never }
            ),
    ],
    [
        'update',
        (context) =>
            call(
                controller.update(),
                { params: { id: ID }, body: { rowVersion: 1, name: 'x' } },
                { context: context as never }
            ),
    ],
    [
        'enable',
        (context) =>
            call(
                controller.enable(),
                { params: { id: ID }, body: { rowVersion: 1 } },
                { context: context as never }
            ),
    ],
    [
        'disable',
        (context) =>
            call(
                controller.disable(),
                { params: { id: ID }, body: { rowVersion: 1 } },
                { context: context as never }
            ),
    ],
    [
        'delete',
        (context) =>
            call(
                controller.delete(),
                { params: { id: ID }, query: { rowVersion: 1 } },
                { context: context as never }
            ),
    ],
    [
        'test',
        (context) =>
            call(
                controller.test(),
                { params: { id: ID }, body: {} },
                { context: context as never }
            ),
    ],
    [
        'rotateCredential',
        (context) =>
            call(
                controller.rotateCredential(),
                { params: { id: ID }, body: {} },
                { context: context as never }
            ),
    ],
    [
        'status',
        (context) =>
            call(
                controller.status(),
                { params: { id: ID } },
                { context: context as never }
            ),
    ],
    [
        'deliveries',
        (context) =>
            call(
                controller.deliveries(),
                { params: { id: ID }, query: {} },
                { context: context as never }
            ),
    ],
]

const writeNames = new Set([
    'create',
    'update',
    'enable',
    'disable',
    'delete',
    'test',
    'rotateCredential',
])

describe('audit stream controller access policy', () => {
    it('declares explicit read/write role ceilings', () => {
        expect(AUDIT_STREAM_READ_ROLES).toEqual([
            'superAdmin',
            'admin',
            'operator',
            'viewer',
        ])
        expect(AUDIT_STREAM_WRITE_ROLES).toEqual(['superAdmin', 'admin'])
    })

    it('declares exactly one access middleware on every procedure', () => {
        const source = readFileSync(
            fileURLToPath(
                new URL('./audit-stream.controller.ts', import.meta.url)
            ),
            'utf8'
        )
        const implementsCount = (source.match(/@Implement\(/g) ?? []).length
        const accessCount = (source.match(/\.use\(accessRequired\(/g) ?? [])
            .length
        expect(implementsCount).toBe(11)
        expect(accessCount).toBe(implementsCount)
        expect((source.match(/\.use\(accessRequired\(/g) ?? []).length).toBe(11)
    })

    it('refuses anonymous callers with 401 on every procedure', async () => {
        const context = makeContext(null)
        for (const [name, invoke] of allCalls) {
            await expect(
                invoke(context),
                `${name} anonymous`
            ).rejects.toMatchObject({ code: 'UNAUTHORIZED' })
        }
    })

    it('keeps mutations and connection tests behind the admin ceiling', async () => {
        for (const role of ['operator', 'viewer', 'user']) {
            const context = makeContext(role)
            for (const [name, invoke] of allCalls) {
                if (!writeNames.has(name)) continue
                await expect(
                    invoke(context),
                    `${name} ${role}`
                ).rejects.toMatchObject({ code: 'FORBIDDEN' })
            }
        }
    })
})
