import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { SignInForm } from '@/app/signin/_components/signin-form'

/**
 * The start of the critical flow: sign-in is the only way into the console, and it must
 * hand the router the destination it was given without trusting an external URL.
 */
const mocks = vi.hoisted(() => ({
    replace: vi.fn(),
    signIn: vi.fn(),
}))

vi.mock('next/navigation', () => ({
    useRouter: () => ({
        replace: mocks.replace,
        push: vi.fn(),
        refresh: vi.fn(),
        back: vi.fn(),
        prefetch: vi.fn(),
    }),
    useSearchParams: () => new URLSearchParams('next=/services'),
    usePathname: () => '/signin',
}))

vi.mock('@/lib/auth', () => ({
    authClient: {
        signIn: {
            email: mocks.signIn,
            passkey: vi.fn(),
        },
    },
    useSession: () => ({ data: undefined }),
}))

vi.mock('@/domains/identity-sso/hooks', () => ({
    usePublicSsoProviders: () => ({ data: undefined }),
}))

describe('sign-in', () => {
    beforeEach(() => {
        mocks.replace.mockReset()
        mocks.signIn.mockReset()
    })

    it('signs in and continues to the requested page', async () => {
        mocks.signIn.mockResolvedValue({ data: {}, error: null })
        const user = userEvent.setup()
        render(<SignInForm next="/services" />)

        await user.type(screen.getByLabelText(/Email/), 'ops@example.test')
        await user.type(
            screen.getByLabelText(/Password/),
            'correct horse battery staple'
        )
        await user.click(screen.getByRole('button', { name: 'Sign in' }))

        await waitFor(() => {
            expect(mocks.signIn).toHaveBeenCalledWith({
                email: 'ops@example.test',
                password: 'correct horse battery staple',
            })
        })
        expect(mocks.replace).toHaveBeenCalledWith('/services')
    })

    it('keeps the person on the form when the password is refused', async () => {
        mocks.signIn.mockResolvedValue({
            data: {},
            error: { status: 401, message: 'Invalid credentials' },
        })
        const user = userEvent.setup()
        render(<SignInForm next="/services" />)

        await user.type(screen.getByLabelText(/Email/), 'ops@example.test')
        await user.type(screen.getByLabelText(/Password/), 'wrong')
        await user.click(screen.getByRole('button', { name: 'Sign in' }))

        expect(
            await screen.findByText(/don’t match an account here/)
        ).not.toBeNull()
        expect(mocks.replace).not.toHaveBeenCalled()
    })
})
