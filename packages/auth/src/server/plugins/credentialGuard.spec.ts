import { beforeEach, describe, expect, it, vi } from 'vitest'

import { credentialGuard, credentialWriteRefusal } from './credentialGuard'

vi.mock('better-auth/api', async (importOriginal) => {
    const actual = await importOriginal<typeof import('better-auth/api')>()
    return {
        ...actual,
        createAuthMiddleware: vi.fn((handler) => ({ handler })),
        getSessionFromCtx: vi.fn(),
    }
})

import { getSessionFromCtx } from 'better-auth/api'

import { CREDENTIAL_RATE_LIMITS } from '../auth/auth'

const handlerOf = (
    guard: ReturnType<typeof credentialGuard>
): ((ctx: unknown) => Promise<void>) =>
    (guard as unknown as { handler: (ctx: unknown) => Promise<void> }).handler

const sessionResponse = () => ({
    session: {
        id: 'session-1',
        createdAt: new Date(0),
        updatedAt: new Date(0),
        userId: 'user-1',
        expiresAt: new Date(0),
        token: 'session-token',
    },
    user: {
        id: 'user-1',
        createdAt: new Date(0),
        updatedAt: new Date(0),
        email: 'user@example.test',
        emailVerified: true,
        name: 'User',
    },
})

function ctxFor(path: string, options: { adapter?: unknown } = {}) {
    return {
        path,
        headers: new Headers(),
        body: {},
        context: {
            adapter: options.adapter ?? {
                findMany: vi.fn(() => Promise.resolve([])),
            },
        },
    }
}

async function refusalOf(action: () => Promise<void>): Promise<{
    status?: unknown
    body?: { code?: string }
}> {
    try {
        await action()
        throw new Error('expected a refusal')
    } catch (error) {
        return error as { status?: unknown; body?: { code?: string } }
    }
}

describe('credentialWriteRefusal', () => {
    it('ignores unrelated endpoints', () => {
        expect(
            credentialWriteRefusal({
                path: '/sign-in/email',
                steppedUp: false,
            })
        ).toBeNull()
    })

    it('refuses 2FA disable and backup-code regeneration without step-up', () => {
        for (const path of [
            '/two-factor/disable',
            '/two-factor/generate-backup-codes',
        ]) {
            expect(credentialWriteRefusal({ path, steppedUp: false })).toBe(
                'reauth-required'
            )
            expect(credentialWriteRefusal({ path, steppedUp: true })).toBeNull()
        }
    })

    it('allows passkey removal only with step-up and more than one passkey', () => {
        expect(
            credentialWriteRefusal({
                path: '/passkey/delete-passkey',
                steppedUp: true,
                passkeyCount: 1,
            })
        ).toBe('last-passkey')
        expect(
            credentialWriteRefusal({
                path: '/passkey/delete-passkey',
                steppedUp: true,
                passkeyCount: 0,
            })
        ).toBe('last-passkey')
        expect(
            credentialWriteRefusal({
                path: '/passkey/delete-passkey',
                steppedUp: true,
                passkeyCount: 2,
            })
        ).toBeNull()
        expect(
            credentialWriteRefusal({
                path: '/passkey/delete-passkey',
                steppedUp: false,
                passkeyCount: 2,
            })
        ).toBe('reauth-required')
    })
})

describe('credentialGuard middleware', () => {
    beforeEach(() => {
        vi.clearAllMocks()
    })

    it('refuses 2FA disable without a fresh passkey step-up', async () => {
        vi.mocked(getSessionFromCtx).mockResolvedValue(sessionResponse())
        const guard = credentialGuard({
            hasStepUp: () => Promise.resolve(false),
        })

        const refusal = await refusalOf(() =>
            handlerOf(guard)(ctxFor('/two-factor/disable'))
        )
        expect(refusal.status).toBe('FORBIDDEN')
        expect(refusal.body?.code).toBe('REAUTH_REQUIRED')
    })

    it('allows 2FA backup-code regeneration with a fresh step-up', async () => {
        vi.mocked(getSessionFromCtx).mockResolvedValue(sessionResponse())
        const guard = credentialGuard({
            hasStepUp: () => Promise.resolve(true),
        })

        await expect(
            handlerOf(guard)(ctxFor('/two-factor/generate-backup-codes'))
        ).resolves.toBeUndefined()
    })

    it('refuses the last passkey even with step-up', async () => {
        vi.mocked(getSessionFromCtx).mockResolvedValue(sessionResponse())
        const guard = credentialGuard({
            hasStepUp: () => Promise.resolve(true),
        })
        const ctx = ctxFor('/passkey/delete-passkey', {
            adapter: {
                findMany: vi.fn(() =>
                    Promise.resolve([{ id: 'only-passkey' }])
                ),
            },
        })

        const refusal = await refusalOf(() => handlerOf(guard)(ctx))
        expect(refusal.status).toBe('FORBIDDEN')
        expect(refusal.body?.code).toBe('LAST_PASSKEY')
    })

    it('allows passkey removal when step-up is fresh and another passkey exists', async () => {
        vi.mocked(getSessionFromCtx).mockResolvedValue(sessionResponse())
        const guard = credentialGuard({
            hasStepUp: () => Promise.resolve(true),
        })
        const ctx = ctxFor('/passkey/delete-passkey', {
            adapter: {
                findMany: vi.fn(() =>
                    Promise.resolve([{ id: 'p1' }, { id: 'p2' }])
                ),
            },
        })

        await expect(handlerOf(guard)(ctx)).resolves.toBeUndefined()
    })

    it('refuses a guarded endpoint without a session', async () => {
        vi.mocked(getSessionFromCtx).mockResolvedValue(null)
        const guard = credentialGuard({
            hasStepUp: () => Promise.resolve(true),
        })

        const refusal = await refusalOf(() =>
            handlerOf(guard)(ctxFor('/two-factor/disable'))
        )
        expect(refusal.status).toBe('UNAUTHORIZED')
    })

    it('does nothing for unguarded endpoints', async () => {
        const guard = credentialGuard()
        await expect(
            handlerOf(guard)(ctxFor('/sign-out'))
        ).resolves.toBeUndefined()
        expect(getSessionFromCtx).not.toHaveBeenCalled()
    })
})

describe('credential rate-limit rules', () => {
    it('limits the real password-reset endpoints and removes the stale path', () => {
        expect(CREDENTIAL_RATE_LIMITS).toMatchObject({
            '/request-password-reset': { window: 300, max: 5 },
            '/reset-password': { window: 300, max: 10 },
            '/send-verification-email': { window: 300, max: 5 },
            '/change-email': { window: 300, max: 5 },
            '/two-factor/disable': { window: 300, max: 5 },
            '/two-factor/generate-backup-codes': { window: 300, max: 10 },
            '/passkey/delete-passkey': { window: 300, max: 10 },
        })
        expect('forget-password' in CREDENTIAL_RATE_LIMITS).toBe(false)
    })
})
