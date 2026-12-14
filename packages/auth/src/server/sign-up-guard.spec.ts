import { describe, expect, it, vi } from 'vitest'

import { maySignUp, type SignUpAuthority } from './auth/auth'

/**
 * `AUTH-070`: sign-up is closed, and re-enabling it does not open it by itself.
 *
 * The only thing that may authorize an account creation through `sign-up/email` is an invitation (or the setup claim)
 * saying yes. These cases pin the closed default.
 */
describe('maySignUp', () => {
    it('refuses everything when no invitation authority is configured', async () => {
        await expect(maySignUp({}, 'new@example.com')).resolves.toBe(false)
    })

    it('asks the authority, normalising the address first', async () => {
        const authority: SignUpAuthority = {
            allows: vi.fn(() => Promise.resolve(true)),
        }

        await expect(
            maySignUp({ signUp: authority }, ' New@Example.com ')
        ).resolves.toBe(true)
        expect(authority.allows).toHaveBeenCalledWith('new@example.com')
    })

    it('refuses when the authority says the invitation is not usable', async () => {
        const authority: SignUpAuthority = {
            allows: () => Promise.resolve(false),
        }

        await expect(
            maySignUp({ signUp: authority }, 'new@example.com')
        ).resolves.toBe(false)
    })

    it('refuses a missing or non-string email without asking anyone', async () => {
        const allows = vi.fn(() => Promise.resolve(true))

        await expect(
            maySignUp({ signUp: { allows } }, undefined)
        ).resolves.toBe(false)
        await expect(maySignUp({ signUp: { allows } }, 42)).resolves.toBe(false)
        await expect(maySignUp({ signUp: { allows } }, '   ')).resolves.toBe(
            false
        )
        expect(allows).not.toHaveBeenCalled()
    })
})
