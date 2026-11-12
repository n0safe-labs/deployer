import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import React from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
    replace: vi.fn(),
    redirectAction: vi.fn(),
    signInEmail: vi.fn(),
    useSetupState: vi.fn(),
}))

vi.mock('@n0safe-labs/ui/components/shadcn/button', () => ({
    Button: ({
        children,
        ...props
    }: React.ButtonHTMLAttributes<HTMLButtonElement>) => (
        <button {...props}>{children}</button>
    ),
}))

vi.mock('@n0safe-labs/ui/components/shadcn/input', () => ({
    Input: (props: React.InputHTMLAttributes<HTMLInputElement>) => (
        <input {...props} />
    ),
}))

vi.mock('@n0safe-labs/ui/components/shadcn/card', () => ({
    Card: ({ children }: { children: React.ReactNode }) => (
        <div>{children}</div>
    ),
    CardHeader: ({ children }: { children: React.ReactNode }) => (
        <div>{children}</div>
    ),
    CardTitle: ({ children }: { children: React.ReactNode }) => (
        <h1>{children}</h1>
    ),
    CardDescription: ({ children }: { children: React.ReactNode }) => (
        <p>{children}</p>
    ),
    CardContent: ({ children }: { children: React.ReactNode }) => (
        <div>{children}</div>
    ),
}))

vi.mock('@n0safe-labs/ui/components/shadcn/alert', () => ({
    Alert: ({ children }: { children: React.ReactNode }) => (
        <div>{children}</div>
    ),
    AlertDescription: ({ children }: { children: React.ReactNode }) => (
        <div>{children}</div>
    ),
}))

vi.mock('@n0safe-labs/ui/components/shadcn/label', () => ({
    Label: ({
        children,
        ...props
    }: React.LabelHTMLAttributes<HTMLLabelElement>) => (
        <label {...props}>{children}</label>
    ),
}))

vi.mock('@n0safe-labs/ui/components/atomics/atoms/Icon', () => ({
    Spinner: () => <span>spinner</span>,
    AlertCircle: () => <span>alert</span>,
}))

vi.mock('@/lib/timing', () => ({
    PageTimingLogger: () => null,
}))

vi.mock('@/actions/redirect', () => ({
    default: mocks.redirectAction,
}))

vi.mock('@/lib/auth', () => ({
    authClient: {
        signIn: {
            email: mocks.signInEmail,
        },
    },
}))

vi.mock('@/domains/setup/hooks', () => ({
    useSetupState: mocks.useSetupState,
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
    useSearchParams: () => new URLSearchParams(window.location.search),
}))

vi.mock('@/routes', () => ({
    Setup: Object.assign(
        vi.fn(
            (
                _params: unknown = {},
                search: Record<string, string | undefined> = {}
            ) => {
                const qs = new URLSearchParams()
                if (search.redirectTo) qs.set('redirectTo', search.redirectTo)
                const query = qs.toString()
                return query ? `/setup?${query}` : '/setup'
            }
        ),
        {
            Link: ({ children }: { children: React.ReactNode }) => (
                <a href="/setup">{children}</a>
            ),
        }
    ),
    AuthSignup: Object.assign(
        vi.fn(() => '/auth/signup'),
        {
            Link: ({ children }: { children: React.ReactNode }) => (
                <a href="/auth/signup">{children}</a>
            ),
        }
    ),
    AuthForgotPassword: Object.assign(
        vi.fn(() => '/auth/forgot-password'),
        {
            Link: ({ children }: { children: React.ReactNode }) => (
                <a href="/auth/forgot-password">{children}</a>
            ),
        }
    ),
    AuthSignin: Object.assign(
        vi.fn(
            (
                _params: unknown = {},
                search: Record<string, string | undefined> = {}
            ) => {
                const qs = new URLSearchParams()
                if (search.redirectTo) qs.set('redirectTo', search.redirectTo)
                if (search.callbackUrl)
                    qs.set('callbackUrl', search.callbackUrl)
                const query = qs.toString()
                return query ? `/auth/signin?${query}` : '/auth/signin'
            }
        ),
        {
            Route: (
                component: (props: {
                    searchParams: { redirectTo?: string; callbackUrl?: string }
                }) => React.ReactElement
            ) => component,
        }
    ),
}))

import SignInPage from './page'
const SignInPageLoose = SignInPage as unknown as React.ComponentType<{
    params?: Record<string, never>
    searchParams: { redirectTo?: string; callbackUrl?: string }
}>

describe('SignIn page', () => {
    beforeEach(() => {
        vi.clearAllMocks()
        mocks.redirectAction.mockResolvedValue(undefined)
    })

    it('redirects to the same-origin setup route with redirectTo when setup is required', async () => {
        mocks.useSetupState.mockReturnValue({
            data: { needsSetup: true },
            isLoading: false,
        })

        // The page reads ?redirectTo from the URL — seed it like a real navigation.
        window.history.replaceState(
            null,
            '',
            '/auth/signin?redirectTo=%2Fdashboard%2Fservices'
        )

        render(
            <SignInPageLoose
                params={{}}
                searchParams={{ redirectTo: '/dashboard/services' }}
            />
        )

        await waitFor(() => {
            // Setup is a SAME-DEPLOYMENT route (the web app serves its own /setup via
            // the shared wizard), so this is a relative, same-origin navigation. It
            // must NOT be an absolute URL: building one previously leaked the private
            // Docker hostname into the browser (ERR_NAME_NOT_RESOLVED).
            expect(mocks.replace).toHaveBeenCalledWith(
                '/setup?redirectTo=%2Fdashboard%2Fservices'
            )
            const target = String(mocks.replace.mock.calls.at(-1)?.[0])
            expect(target.startsWith('/')).toBe(true)
            expect(target).not.toContain('nextjs-nestjs')
        })

        expect(screen.getByText('Redirecting to setup...')).toBeInTheDocument()
    })

    it('redirects to redirectTo after successful signin', async () => {
        mocks.useSetupState.mockReturnValue({
            data: { needsSetup: false },
            isLoading: false,
        })
        mocks.signInEmail.mockResolvedValue({ data: { user: { id: 'u1' } } })

        // The page reads ?redirectTo from the URL at submit time — seed it like a real navigation.
        window.history.replaceState(
            null,
            '',
            '/auth/signin?redirectTo=%2Fdashboard%2Fservices'
        )

        render(
            <SignInPageLoose
                params={{}}
                searchParams={{ redirectTo: '/dashboard/services' }}
            />
        )

        fireEvent.change(screen.getByLabelText(/email address/i), {
            target: { value: 'admin@admin.com' },
        })
        fireEvent.change(screen.getByLabelText(/^password$/i), {
            target: { value: 'adminadmin' },
        })

        fireEvent.click(
            screen.getByRole('button', { name: /sign in with email/i })
        )

        await waitFor(() => {
            expect(mocks.redirectAction).toHaveBeenCalledWith(
                '/dashboard/services'
            )
        })
    })

    it('shows a field error once the invalid email field is touched', async () => {
        mocks.useSetupState.mockReturnValue({
            data: { needsSetup: false },
            isLoading: false,
        })

        render(<SignInPageLoose params={{}} searchParams={{}} />)

        const emailInput = screen.getByLabelText(/email address/i)
        fireEvent.change(emailInput, { target: { value: 'not-an-email' } })
        // TanStack Form only validates touched fields — touch happens on blur,
        // mirroring a user leaving the field.
        fireEvent.blur(emailInput)

        await waitFor(() => {
            expect(screen.getByRole('alert')).toHaveTextContent(
                /please enter a valid email address/i
            )
        })
        expect(mocks.signInEmail).not.toHaveBeenCalled()
    })

    it('surfaces API errors instead of failing silently', async () => {
        mocks.useSetupState.mockReturnValue({
            data: { needsSetup: false },
            isLoading: false,
        })
        mocks.signInEmail.mockResolvedValue({
            error: { message: 'Invalid email or password' },
        })

        render(<SignInPageLoose params={{}} searchParams={{}} />)

        fireEvent.change(screen.getByLabelText(/email address/i), {
            target: { value: 'admin@admin.com' },
        })
        fireEvent.change(screen.getByLabelText(/^password$/i), {
            target: { value: 'adminadmin' },
        })
        fireEvent.click(
            screen.getByRole('button', { name: /sign in with email/i })
        )

        await waitFor(() => {
            expect(
                screen.getByText('Invalid email or password')
            ).toBeInTheDocument()
        })
        expect(mocks.redirectAction).not.toHaveBeenCalled()
    })

    it('recovers when the auth request rejects (network failure)', async () => {
        mocks.useSetupState.mockReturnValue({
            data: { needsSetup: false },
            isLoading: false,
        })
        mocks.signInEmail.mockRejectedValue(new Error('Network unreachable'))

        render(<SignInPageLoose params={{}} searchParams={{}} />)

        fireEvent.change(screen.getByLabelText(/email address/i), {
            target: { value: 'admin@admin.com' },
        })
        fireEvent.change(screen.getByLabelText(/^password$/i), {
            target: { value: 'adminadmin' },
        })

        const submit = screen.getByRole('button', {
            name: /sign in with email/i,
        })
        fireEvent.click(submit)

        await waitFor(() => {
            expect(screen.getByText('Network unreachable')).toBeInTheDocument()
        })

        // Regression guard: the button must be re-enabled (previously it stayed
        // disabled forever because isLoading was never reset on throw).
        await waitFor(() => {
            expect(submit).not.toBeDisabled()
        })
    })
})
