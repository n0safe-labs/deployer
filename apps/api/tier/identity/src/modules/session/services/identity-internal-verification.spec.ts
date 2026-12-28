import { Effect } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import type { IdentityCredentialVerifyInput } from '@deployer/identity-contracts'
import { RateLimiter, type RateLimiterShape } from '@deployer/rate-limit'
import { AuthCoreService } from '@deployer/shared/core/modules/auth/services/auth-core.service'

import {
    IdentityInternalService,
    type IdentityInternalServiceShape,
} from './identity-internal.service'

/**
 * The peer credential check behind fleet's app-instance registration.
 *
 * The fake exposes ONLY the Better Auth internal path (`findUserByEmail`,
 * `password.*`): if the service reached for `signInEmail`, the fake has no such
 * method and the case fails. `createSession` exists precisely so the "no session
 * row" assertion can be made.
 */

const INVALID = { valid: false, userId: null, role: null }
const EMAIL = 'person@example.com'
const PASSWORD = 'correct horse battery staple'
const STORED_HASH = 'stored-password-hash'
const MAX_PASSWORD_LENGTH = 128
const SOURCE = 'fleet'

type CredentialRecord = {
    readonly user: { readonly id: string; readonly role?: unknown }
    readonly accounts: readonly {
        readonly providerId: string
        readonly accountId: string
        readonly password?: string
    }[]
}

const CREDENTIAL_RECORD: CredentialRecord = {
    user: { id: 'user-1', role: 'admin' },
    accounts: [
        {
            providerId: 'credential',
            accountId: 'user-1',
            password: STORED_HASH,
        },
    ],
}

function fakeIdentity(record: CredentialRecord | null) {
    const findUserByEmail = vi.fn(
        (_email: string, _options?: { includeAccounts: boolean }) =>
            Promise.resolve(record)
    )
    const hash = vi.fn((_password: string) =>
        Promise.resolve('fresh-password-hash')
    )
    const verify = vi.fn((_data: { hash: string; password: string }) =>
        Promise.resolve(true)
    )
    const createSession = vi.fn()

    const context = {
        internalAdapter: { findUserByEmail, createSession },
        password: {
            hash,
            verify,
            config: { maxPasswordLength: MAX_PASSWORD_LENGTH },
        },
    }

    return {
        instance: { api: {}, $context: Promise.resolve(context) },
        findUserByEmail,
        hash,
        verify,
        createSession,
    }
}

function input(
    password: string = PASSWORD,
    email: string = EMAIL
): IdentityCredentialVerifyInput {
    return { email, password }
}

function limiter(max: number): RateLimiterShape {
    // A fixed clock: the window never advances inside one case.
    return new RateLimiter.live({ windowMs: 60_000, max, now: () => 0 })
}

function service(
    emailLimiter: RateLimiterShape = limiter(5),
    sourceLimiter: RateLimiterShape = limiter(60)
): IdentityInternalServiceShape {
    return new IdentityInternalService.live(
        undefined,
        emailLimiter,
        sourceLimiter
    )
}

function run(
    sessions: IdentityInternalServiceShape,
    fake: ReturnType<typeof fakeIdentity>,
    verifyInput: IdentityCredentialVerifyInput
) {
    return Effect.runPromise(
        sessions.verifyCredential(verifyInput, SOURCE).pipe(
            Effect.provideService(AuthCoreService, fake as never)
        )
    )
}

describe('IdentityInternalService.verifyCredential', () => {
    it('verifies the stored hash and answers the user id and role, minting nothing', async () => {
        const fake = fakeIdentity(CREDENTIAL_RECORD)

        const result = await run(
            service(),
            fake,
            input(PASSWORD, '  Person@Example.COM  ')
        )

        expect(result).toEqual({ valid: true, userId: 'user-1', role: 'admin' })
        // Trimmed and lowercased before the lookup.
        expect(fake.findUserByEmail).toHaveBeenCalledWith(EMAIL, {
            includeAccounts: true,
        })
        expect(fake.verify).toHaveBeenCalledWith({
            hash: STORED_HASH,
            password: PASSWORD,
        })
        // A successful verify does no extra hashing, and never creates a session.
        expect(fake.hash).not.toHaveBeenCalled()
        expect(fake.createSession).not.toHaveBeenCalled()
    })

    it('answers the same invalid shape for a wrong password and an unknown email', async () => {
        const wrongPassword = fakeIdentity(CREDENTIAL_RECORD)
        wrongPassword.verify.mockResolvedValue(false)
        const unknownEmail = fakeIdentity(null)

        const wrongResult = await run(service(), wrongPassword, input())
        const unknownResult = await run(service(), unknownEmail, input())

        expect(wrongResult).toEqual(INVALID)
        expect(unknownResult).toEqual(INVALID)
        expect(wrongResult).toEqual(unknownResult)
    })

    it('hashes on an unknown email to keep the timing class equal, without verifying', async () => {
        const fake = fakeIdentity(null)

        const result = await run(service(), fake, input())

        expect(result).toEqual(INVALID)
        expect(fake.hash).toHaveBeenCalledTimes(1)
        expect(fake.hash).toHaveBeenCalledWith(PASSWORD)
        expect(fake.verify).not.toHaveBeenCalled()
    })

    it('hashes when the credential account carries no password, without verifying', async () => {
        const fake = fakeIdentity({
            user: { id: 'user-1', role: 'admin' },
            accounts: [{ providerId: 'credential', accountId: 'user-1' }],
        })

        const result = await run(service(), fake, input())

        expect(result).toEqual(INVALID)
        expect(fake.hash).toHaveBeenCalledTimes(1)
        expect(fake.verify).not.toHaveBeenCalled()
    })

    it('rate limits per email before the lookup', async () => {
        const fake = fakeIdentity(CREDENTIAL_RECORD)
        const sessions = service(limiter(1))

        expect(await run(sessions, fake, input())).toEqual({
            valid: true,
            userId: 'user-1',
            role: 'admin',
        })
        expect(await run(sessions, fake, input())).toEqual(INVALID)
        // The refused call never reached the auth store.
        expect(fake.findUserByEmail).toHaveBeenCalledTimes(1)
        expect(fake.verify).toHaveBeenCalledTimes(1)
    })

    it('rate limits per source with an independent limiter', async () => {
        const fake = fakeIdentity(CREDENTIAL_RECORD)
        const sessions = service(limiter(5), limiter(1))

        expect(await run(sessions, fake, input())).toEqual({
            valid: true,
            userId: 'user-1',
            role: 'admin',
        })
        // A different email, same peer: the source budget is what refuses it.
        expect(
            await run(sessions, fake, input(PASSWORD, 'other@example.com'))
        ).toEqual(INVALID)
        expect(fake.findUserByEmail).toHaveBeenCalledTimes(1)
    })

    it('rejects an over-long password before hashing or verifying', async () => {
        const fake = fakeIdentity(CREDENTIAL_RECORD)

        const result = await run(
            service(),
            fake,
            input('x'.repeat(MAX_PASSWORD_LENGTH + 1))
        )

        expect(result).toEqual(INVALID)
        expect(fake.findUserByEmail).not.toHaveBeenCalled()
        expect(fake.hash).not.toHaveBeenCalled()
        expect(fake.verify).not.toHaveBeenCalled()
    })

    it('never returns the password or the stored hash', async () => {
        const valid = fakeIdentity(CREDENTIAL_RECORD)
        const wrongPassword = fakeIdentity(CREDENTIAL_RECORD)
        wrongPassword.verify.mockResolvedValue(false)

        const serialized = JSON.stringify([
            await run(service(), valid, input()),
            await run(service(), wrongPassword, input()),
        ])

        expect(serialized).not.toContain(PASSWORD)
        expect(serialized).not.toContain(STORED_HASH)
    })
})
