import { Effect } from 'effect'
import { beforeEach, describe, expect, it, vi } from 'vitest'

/**
 * The admin bootstrap is the one place the platform writes a super-admin from
 * environment variables, so the assertions are about the two things it must NOT
 * do: invent credentials, and elevate a user it merely recognised by email.
 *
 * `./auth-database` is mocked so no real Postgres is needed to answer "did it
 * write a role?": the lookup returns an Effect, and the provisioning branch
 * hands a fake Drizzle handle to the mocked Better Auth factory. The credential
 * decision never reaches the database at all.
 */

const fakeDb = { tag: 'fake-auth-db' }

const findAuthUserIdByEmail = vi.fn()
const withAuthDatabase = vi.fn(
    (
        _databaseUrl: string,
        use: (db: typeof fakeDb) => Effect.Effect<unknown, unknown>
    ) => use(fakeDb)
)

vi.mock('./auth-database', () => ({
    findAuthUserIdByEmail,
    withAuthDatabase,
}))

const createBetterAuth = vi.fn(() => ({
    auth: { $context: Promise.resolve({}) },
}))
const provisionUserAccount = vi.fn(() => Promise.resolve('created-user-id'))

vi.mock('../../config/auth/auth', () => ({
    // Synchronous: the real factory returns the instance, it does not await it.
    provisioningSecret: () => 'test-secret',
    createBetterAuth,
}))

vi.mock('@deployer/auth/server', () => ({
    provisionUserAccount,
}))

const { ensureDefaultAdmin } = await import('./default-admin.bootstrap')

describe('ensureDefaultAdmin', () => {
    beforeEach(() => {
        vi.clearAllMocks()
        delete process.env.DEFAULT_ADMIN_EMAIL
        delete process.env.DEFAULT_ADMIN_PASSWORD
        findAuthUserIdByEmail.mockReturnValue(Effect.succeed(null))
    })

    it('refuses to create an account when no credentials are configured', async () => {
        // No `admin@admin.com` / `adminadmin` fallback: a forgotten variable used to
        // ship a known super-admin password on every install.
        const result = await ensureDefaultAdmin('postgres://unused/db')

        expect(result.outcome).toBe('failed')
        if (result.outcome !== 'failed') throw new Error('expected a refusal')
        expect(result.error).toContain('DEFAULT_ADMIN_EMAIL')
        expect(result.error).toContain('DEFAULT_ADMIN_PASSWORD')

        // Nothing was opened and nothing was written.
        expect(findAuthUserIdByEmail).not.toHaveBeenCalled()
        expect(withAuthDatabase).not.toHaveBeenCalled()
        expect(provisionUserAccount).not.toHaveBeenCalled()
    })

    it('refuses an email with no password instead of inventing one', async () => {
        const result = await ensureDefaultAdmin('postgres://unused/db', {
            email: 'operator@example.com',
        })

        expect(result.outcome).toBe('failed')
        expect(findAuthUserIdByEmail).not.toHaveBeenCalled()
        expect(withAuthDatabase).not.toHaveBeenCalled()
        expect(provisionUserAccount).not.toHaveBeenCalled()
    })

    it('reports an existing user WITHOUT promoting them', async () => {
        // Matching an email in `DEFAULT_ADMIN_EMAIL` is not a grant. Elevation is an
        // explicit admin action, never a side effect of a boot.
        findAuthUserIdByEmail.mockReturnValue(Effect.succeed('u1'))

        const result = await ensureDefaultAdmin('postgres://unused/db', {
            email: 'existing@example.com',
            password: 'configured-password',
        })

        expect(result).toEqual({ outcome: 'existed', userId: 'u1' })
        expect(withAuthDatabase).not.toHaveBeenCalled()
        expect(createBetterAuth).not.toHaveBeenCalled()
        expect(provisionUserAccount).not.toHaveBeenCalled()
    })

    it('creates the admin through the internal adapter with the role, not sign-up', async () => {
        const result = await ensureDefaultAdmin('postgres://unused/db', {
            email: 'fresh@example.com',
            password: 'configured-password',
        })

        expect(result).toEqual({
            outcome: 'created',
            userId: 'created-user-id',
        })
        expect(withAuthDatabase).toHaveBeenCalledWith(
            'postgres://unused/db',
            expect.any(Function)
        )
        expect(createBetterAuth).toHaveBeenCalledWith(
            fakeDb,
            expect.anything(),
            'test-secret'
        )
        expect(provisionUserAccount).toHaveBeenCalledWith(
            expect.anything(),
            expect.objectContaining({
                email: 'fresh@example.com',
                role: 'superAdmin',
            })
        )
    })

    it('maps a lookup failure to failed without provisioning', async () => {
        findAuthUserIdByEmail.mockReturnValue(
            Effect.fail(new Error('lookup exploded'))
        )

        const result = await ensureDefaultAdmin('postgres://unused/db', {
            email: 'fresh@example.com',
            password: 'configured-password',
        })

        expect(result).toEqual({ outcome: 'failed', error: 'lookup exploded' })
        expect(withAuthDatabase).not.toHaveBeenCalled()
        expect(provisionUserAccount).not.toHaveBeenCalled()
    })
})
