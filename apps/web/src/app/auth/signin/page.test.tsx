import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import React from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
    replace: vi.fn(),
    redirectAction: vi.fn(),
    signInEmail: vi.fn(),
    useSetupState: vi.fn(),
}))

vi.mock('@/actions/redirect', () => ({
    default: mocks.redirectAction,
}))

vi.mock('@/lib/auth', () => ({
    authClient: {
        signIn: {
            email: mocks.signInEmail,
        },
        isLastUsedLoginMethod: () => false,
    },
}))

vi.mock('@/domains/setup/hooks', () => ({
    useSetupState: mocks.useSetupState,
}))

vi.mock('@/lib/timing', () => ({
    PageTimingLogger: () => null,
}))

vi.mock('next/navigation', () => ({
    useRouter: () => ({
        replace: mocks.replace,
        push: vi.fn(),
        prefetch: vi.fn(),
        back: vi.fn(),
        forward: vi.fn(),
        refresh: vi.fn(),
    }),
}))

const routeLink =
    (href: string) =>
    ({ children, ...props }: { children?: React.ReactNode }) => (
        <a href={href} {...props}>
            {children}
        </a>
    )

vi.mock('@/routes', () => ({
    AuthReset: Object.assign(vi.fn(() => '/auth/reset'), {
        Link: routeLink('/auth/reset'),
    }),
    AuthChallenge: vi.fn(
        (_params: unknown = {}, search?: { returnTo?: string }) =>
            search?.returnTo
                ? `/auth/challenge?returnTo=${encodeURIComponent(search.returnTo)}`
                : '/auth/challenge'
    ),
    AuthSignin: Object.assign(vi.fn(() => '/auth/signin'), {
        Link: routeLink('/auth/signin'),
    }),
}))

import SignInPage from './page'

function seedUrl(search = '') {
    window.history.replaceState(null, '', `/auth/signin${search}`)
}

describe('SignIn page', () => {
    beforeEach(() => {
        vi.clearAllMocks()
        mocks.redirectAction.mockResolvedValue(undefined)
        mocks.useSetupState.mockReturnValue({
            data: { needsSetup: false },
            isLoading: false,
        })
        seedUrl()
    })

    function fillAndSubmit() {
        fireEvent.change(screen.getByLabelText(/email address/i), {
            target: { value: 'admin@admin.com' },
        })
        fireEvent.change(screen.getByLabelText(/^password/i), {
            target: { value: 'adminadmin' },
        })
        fireEvent.click(screen.getByRole('button', { name: /^sign in$/i }))
    }

    it('redirects to the same-origin setup route with the return target', async () => {
        mocks.useSetupState.mockReturnValue({
            data: { needsSetup: true },
            isLoading: false,
        })
        seedUrl('?returnTo=%2Fdashboard%2Fservices')

        render(<SignInPage />)

        await waitFor(() => {
            expect(mocks.replace).toHaveBeenCalledWith(
                '/setup?redirectTo=%2Fdashboard%2Fservices'
            )
            expect(String(mocks.replace.mock.calls.at(-1)?.[0])).not.toContain(
                'nextjs-nestjs'
            )
        })
    })

    it('redirects to returnTo after a successful sign-in', async () => {
        mocks.signInEmail.mockResolvedValue({ data: { user: { id: 'u1' } } })
        seedUrl('?returnTo=%2Fdashboard%2Fservices')

        render(<SignInPage />)
        fillAndSubmit()

        await waitFor(() => {
            expect(mocks.redirectAction).toHaveBeenCalledWith(
                '/dashboard/services'
            )
        })
    })

    it('moves a second-factor account to the challenge route with returnTo', async () => {
        mocks.signInEmail.mockResolvedValue({
            data: { twoFactorRedirect: true },
        })
        seedUrl('?returnTo=%2Fdashboard%2Fservices')

        render(<SignInPage />)
        fillAndSubmit()

        await waitFor(() => {
            expect(mocks.replace).toHaveBeenCalledWith(
                '/auth/challenge?returnTo=%2Fdashboard%2Fservices'
            )
        })
        expect(mocks.redirectAction).not.toHaveBeenCalled()
    })

    it('renders a provider error code through the one copy table', async () => {
        seedUrl('?error=TOO_MANY_REQUESTS')

        render(<SignInPage />)

        await waitFor(() => {
            expect(screen.getByRole('alert')).toHaveTextContent(
                /too many attempts/i
            )
        })
    })

    it('shows the field error once the invalid email field is touched', async () => {
        render(<SignInPage />)

        const emailInput = screen.getByLabelText(/email address/i)
        fireEvent.change(emailInput, { target: { value: 'not-an-email' } })
        fireEvent.blur(emailInput)

        await waitFor(() => {
            expect(screen.getByText(/valid email address/i)).toBeInTheDocument()
        })
        expect(mocks.signInEmail).not.toHaveBeenCalled()
    })

    it('recovers when the auth request rejects (network failure)', async () => {
        mocks.signInEmail.mockRejectedValue(new Error('Network unreachable'))

        render(<SignInPage />)
        fillAndSubmit()

        await waitFor(() => {
            expect(screen.getByRole('alert')).toHaveTextContent(
                /server did not answer/i
            )
        })
        expect(
            screen.getByRole('button', { name: /^sign in$/i })
        ).not.toBeDisabled()
    })
})
