import { describe, expect, it, vi } from 'vitest'
import * as z from 'zod'

import { invitePlugin } from './invite/invite'

/**
 * Behaviour of the two endpoints the audit found broken: the status filters (`usedAt` is `null` from the database, not
 * `undefined`) and the single-use claim in `validate` (it used to mark the invite after writing the account, so two
 * concurrent validates both provisioned).
 *
 * `createAuthEndpoint` is mocked by `invite.spec.ts` for the same plugin; here it is mocked to hand back the handler so
 * the flow can be driven with a fake adapter — no database, no HTTP.
 */
vi.mock('better-auth/api', () => ({
    createAuthEndpoint: vi.fn((path, config, handler) => ({
        path,
        config,
        handler,
    })),
    sessionMiddleware: vi.fn(),
}))

vi.mock('better-auth/crypto', () => ({
    generateRandomString: vi.fn(() => 'spent-token-random'),
}))

const roleSchema = z.union([z.literal('admin'), z.literal('user')]) as never

type Handler = (ctx: unknown) => Promise<unknown>

const plugin = () =>
    invitePlugin({
        inviteDurationDays: 7,
        roleSchema,
        canCreateInvite: () => true,
        getDate: () => new Date('2026-11-01T00:00:00.000Z'),
    })

const invite = (overrides: Record<string, unknown> = {}) => ({
    id: 'inv-1',
    token: 'invite-token',
    email: 'new@example.com',
    role: 'user',
    createdAt: new Date('2026-10-31T00:00:00.000Z'),
    expiresAt: new Date('2026-11-08T00:00:00.000Z'),
    usedAt: null,
    invitedUserId: 'user-9',
    ...overrides,
})

/** A context shaped like Better Auth's, with the error/json helpers the handlers use. */
function contextOf(
    adapter: Record<string, unknown>,
    body: Record<string, unknown>,
    query: Record<string, unknown> = {},
    user: { id: string; role: string } = { id: 'admin-1', role: 'admin' }
) {
    return {
        context: {
            session: { user: { id: user.id } },
            adapter,
            password: {
                hash: vi.fn((password: string) =>
                    Promise.resolve(`hashed:${password}`)
                ),
            },
            internalAdapter: {
                findUserById: vi.fn(() => Promise.resolve(user)),
            },
        },
        body,
        query,
        json: (payload: unknown, init?: unknown) => ({ payload, init }),
        error: (code: string, payload: { message: string }) =>
            Object.assign(new Error(payload.message), { code }),
    }
}

describe('/invite/list filters', () => {
    const list = () =>
        (plugin().endpoints.list as unknown as { handler: Handler }).handler

    it('treats a null usedAt as pending, not as used', async () => {
        const adapter = {
            findMany: vi.fn(() =>
                Promise.resolve([
                    invite({ id: 'a', token: 'pending', usedAt: null }),
                    invite({
                        id: 'b',
                        token: 'used',
                        usedAt: new Date('2026-10-31T12:00:00.000Z'),
                    }),
                ])
            ),
        }

        const result = (await list()(
            contextOf(adapter, {}, { status: 'pending' })
        )) as { payload: { invitations: { id: string }[] } }

        expect(result.payload.invitations.map((row) => row.id)).toEqual(['a'])
    })

    it('returns only the used rows for status=used', async () => {
        const adapter = {
            findMany: vi.fn(() =>
                Promise.resolve([
                    invite({ id: 'a', token: 'pending', usedAt: null }),
                    invite({
                        id: 'b',
                        token: 'used',
                        usedAt: new Date('2026-10-31T12:00:00.000Z'),
                    }),
                ])
            ),
        }

        const result = (await list()(
            contextOf(adapter, {}, { status: 'used' })
        )) as { payload: { invitations: { id: string }[] } }

        expect(result.payload.invitations.map((row) => row.id)).toEqual(['b'])
    })
})

describe('/invite/validate single use', () => {
    const validate = () =>
        (plugin().endpoints.validate as unknown as { handler: Handler }).handler

    it('claims the invite before writing anything, and rotates its token', async () => {
        const adapter = {
            findOne: vi.fn(
                (args: { model: string; where: { value: string }[] }) => {
                    if (args.model === 'account') return Promise.resolve(null)
                    return Promise.resolve(
                        args.where[0]?.value === 'invite-token'
                            ? invite()
                            : invite({
                                  token: 'invite-token.spent.spent-token-random',
                                  usedAt: new Date('2026-11-01T00:00:00.000Z'),
                              })
                    )
                }
            ),
            update: vi.fn(
                (_args: { update: { token: string; usedAt: Date } }) =>
                    Promise.resolve(null)
            ),
            create: vi.fn(() => Promise.resolve(null)),
        }

        await validate()(
            contextOf(adapter, {
                token: 'invite-token',
                password: 'correct-horse',
                name: 'New',
            })
        )

        const claim = adapter.update.mock.calls[0]?.[0]
        expect(claim?.update.token).toBe(
            'invite-token.spent.spent-token-random'
        )
        expect(adapter.create).toHaveBeenCalledTimes(1)
    })

    it('refuses when another caller already consumed the invite', async () => {
        const adapter = {
            // The row exists under the original token, but the spent-token read-back finds nothing: this caller lost.
            findOne: vi.fn(
                (args: { model: string; where: { value: string }[] }) =>
                    Promise.resolve(
                        args.model === 'platformInvite' &&
                            args.where[0]?.value === 'invite-token'
                            ? invite()
                            : null
                    )
            ),
            update: vi.fn(() => Promise.resolve(null)),
            create: vi.fn(() => Promise.resolve(null)),
        }

        await expect(
            validate()(
                contextOf(adapter, {
                    token: 'invite-token',
                    password: 'correct-horse',
                    name: 'New',
                })
            )
        ).rejects.toThrow(/already been used/)
        expect(adapter.create).not.toHaveBeenCalled()
    })

    it('refuses an expired invite without claiming it', async () => {
        const adapter = {
            findOne: vi.fn(() =>
                Promise.resolve(
                    invite({ expiresAt: new Date('2026-10-01T00:00:00.000Z') })
                )
            ),
            update: vi.fn(() => Promise.resolve(null)),
            create: vi.fn(() => Promise.resolve(null)),
        }

        await expect(
            validate()(
                contextOf(adapter, {
                    token: 'invite-token',
                    password: 'correct-horse',
                    name: 'New',
                })
            )
        ).rejects.toThrow(/Invalid or expired invite/)
        expect(adapter.update).not.toHaveBeenCalled()
    })
})

describe('/invite/check expiry', () => {
    const check = () =>
        (plugin().endpoints.check as unknown as { handler: Handler }).handler

    it('reports an expired invite as invalid instead of handing it to the accept page', async () => {
        const adapter = {
            findOne: vi.fn(() =>
                Promise.resolve(
                    invite({ expiresAt: new Date('2026-10-01T00:00:00.000Z') })
                )
            ),
        }

        const result = (await check()(
            contextOf(adapter, { token: 'invite-token' })
        )) as { payload: { valid: boolean } }

        expect(result.payload.valid).toBe(false)
    })

    it('reports an already-used invite as invalid', async () => {
        const adapter = {
            findOne: vi.fn(() =>
                Promise.resolve(
                    invite({ usedAt: new Date('2026-10-31T12:00:00.000Z') })
                )
            ),
        }

        const result = (await check()(
            contextOf(adapter, { token: 'invite-token' })
        )) as { payload: { valid: boolean } }

        expect(result.payload.valid).toBe(false)
    })
})

/**
 * `AUTH-002` / `AUTH-042`: the invite endpoints are gates, not just role-validated forms.
 *
 * The escalation chain the audit found was: any session creates an invite for `superAdmin`, gets the
 * token in the response, validates it, and holds the root role. Each link is asserted here against
 * the refusal it must produce — not only the happy path.
 */
describe('/invite authorization gates', () => {
    const gatedPlugin = (overrides: {
        canCreateInvite?: (user: { role?: string | undefined }) => boolean
        canInviteRole?: (
            user: { role?: string | undefined },
            role: string
        ) => boolean
    }) =>
        invitePlugin({
            inviteDurationDays: 7,
            roleSchema,
            canCreateInvite: overrides.canCreateInvite ?? (() => true),
            canInviteRole: overrides.canInviteRole ?? (() => true),
            getDate: () => new Date('2026-11-01T00:00:00.000Z'),
        })

    const handlerOf = (
        plugin: ReturnType<typeof gatedPlugin>,
        name: string
    ) => {
        const handler = (
            plugin.endpoints as unknown as Record<string, { handler: Handler }>
        )[name]?.handler
        if (handler === undefined) throw new Error(`no ${name} endpoint`)
        return handler
    }

    it('refuses /invite/create for a plain session and writes nothing', async () => {
        const adapter = {
            findOne: vi.fn(() => Promise.resolve(null)),
            create: vi.fn(() => Promise.resolve(null)),
        }

        await expect(
            handlerOf(
                gatedPlugin({
                    canCreateInvite: (user) => user.role === 'admin',
                }),
                'create'
            )(
                contextOf(
                    adapter,
                    { email: 'new@example.com', role: 'user' },
                    {},
                    { id: 'plain-1', role: 'user' }
                )
            )
        ).rejects.toMatchObject({ code: 'FORBIDDEN' })
        expect(adapter.create).not.toHaveBeenCalled()
    })

    it('refuses /invite/list for a plain session instead of leaking tokens', async () => {
        const adapter = { findMany: vi.fn(() => Promise.resolve([])) }

        await expect(
            handlerOf(
                gatedPlugin({ canCreateInvite: () => false }),
                'list'
            )(contextOf(adapter, {}, {}, { id: 'plain-1', role: 'user' }))
        ).rejects.toMatchObject({ code: 'FORBIDDEN' })
        expect(adapter.findMany).not.toHaveBeenCalled()
    })

    it('refuses an invitation above the inviter even when it may create invites', async () => {
        const adapter = {
            findOne: vi.fn(() => Promise.resolve(null)),
            create: vi.fn(() => Promise.resolve(null)),
        }

        // The inviter is a legitimate administrator, but the role it asks for is its own rank: refused
        // before the invited account is minted.
        await expect(
            handlerOf(
                gatedPlugin({
                    canCreateInvite: (user) => user.role === 'admin',
                    canInviteRole: (user, _role) => user.role === 'superAdmin',
                }),
                'create'
            )(
                contextOf(
                    adapter,
                    { email: 'peer@example.com', role: 'admin' },
                    {},
                    { id: 'admin-1', role: 'admin' }
                )
            )
        ).rejects.toMatchObject({ code: 'FORBIDDEN' })
        expect(adapter.create).not.toHaveBeenCalled()
    })
})
