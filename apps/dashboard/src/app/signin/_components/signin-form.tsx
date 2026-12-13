'use client'

import { Fingerprint, KeyRound } from 'lucide-react'
import type { Route } from 'next'
import { useRouter } from 'next/navigation'
import { useEffect, useState, type SyntheticEvent } from 'react'

import {
    Button,
    Checkbox,
    Field,
    InlineAlert,
    TextInput,
} from '@deployer/ui/dashboard'

import { PasswordInput } from '@/components/forms/password-input'
import { usePublicSsoProviders } from '@/domains/identity-sso/hooks'
import { authClient, useSession } from '@/lib/auth'

interface AuthFailure {
    status?: number | undefined
    message?: string | undefined
}

/** The status is the fact; the message is only a fallback for an unknown code. */
function signInFailure(error: AuthFailure | undefined): string {
    if (error?.status === 429) {
        return 'Too many sign-in attempts. Wait a minute and try again.'
    }
    if (error?.status === 403) {
        return 'Sign-in was refused for this account. Ask an administrator if you expect access.'
    }
    if (error?.status === 400 || error?.status === 401) {
        return 'That email and password don’t match an account here.'
    }
    if (error?.status === undefined) {
        return 'Could not reach the server. Check your connection and try again.'
    }
    return error.message ?? 'Sign-in failed. Try again.'
}

function socialFailure(error: AuthFailure | undefined): string {
    if (error?.status === undefined) {
        return 'Could not reach the server to start the sign-in. Check your connection and try again.'
    }
    return (
        error.message ??
        'The identity provider could not start the sign-in. Try again or use a password.'
    )
}

/**
 * The second step, for an account with two-factor on: the password was right, the session starts
 * once a code from the authenticator app (or one saved backup code) is accepted.
 */
function CodeForm({
    destination,
    onBack,
}: {
    destination: Route
    onBack: () => void
}) {
    const router = useRouter()
    const [backup, setBackup] = useState(false)
    const [code, setCode] = useState('')
    const [trust, setTrust] = useState(false)
    const [error, setError] = useState<string | null>(null)
    const [busy, setBusy] = useState(false)

    async function onSubmit(event: SyntheticEvent<HTMLFormElement>) {
        event.preventDefault()
        const value = backup ? code.trim() : code.replace(/[\s-]/g, '')
        if (value === '') {
            setError(
                backup
                    ? 'Enter one of your backup codes.'
                    : 'Enter the 6 digits from your authenticator app.'
            )
            return
        }
        setBusy(true)
        setError(null)
        try {
            const result = backup
                ? await authClient.twoFactor.verifyBackupCode({ code: value })
                : await authClient.twoFactor.verifyTotp({
                      code: value,
                      trustDevice: trust,
                  })
            if (result.error) {
                setError(
                    backup
                        ? 'That backup code was not accepted. Each code works once: try another.'
                        : 'That code was not accepted. Enter the code the app shows now, or use a backup code.'
                )
                return
            }
            router.replace(destination)
        } catch {
            setError(
                'Could not reach the server. Check your connection and try again.'
            )
        } finally {
            setBusy(false)
        }
    }

    return (
        <form
            noValidate
            // Before hydration a submit is a native one. POST keeps a password out of the URL that a
            // GET fallback would put there; after hydration the handler does the work.
            method="post"
            onSubmit={(event) => void onSubmit(event)}
            className="space-y-5"
        >
            <Field
                label={backup ? 'Backup code' : 'Authenticator code'}
                hint={
                    backup
                        ? 'One of the codes you saved when you turned on two-factor.'
                        : 'The 6 digits your authenticator app shows now.'
                }
                required
            >
                <TextInput
                    name="code"
                    mono
                    value={code}
                    onChange={(event) => {
                        setCode(event.target.value)
                    }}
                    inputMode={backup ? 'text' : 'numeric'}
                    autoComplete="one-time-code"
                    autoCapitalize="none"
                    spellCheck={false}
                />
            </Field>
            {backup ? null : (
                <Checkbox
                    checked={trust}
                    onCheckedChange={setTrust}
                    label="Trust this device for 30 days"
                    description="It will not ask for a code again on this browser."
                />
            )}
            {error ? (
                <InlineAlert tone="danger" title="Couldn’t sign in">
                    {error}
                </InlineAlert>
            ) : null}
            <Button
                type="submit"
                variant="primary"
                size="lg"
                className="w-full"
                loading={busy}
            >
                {busy ? 'Checking…' : 'Verify and sign in'}
            </Button>
            <div className="flex flex-wrap justify-between gap-3">
                <Button
                    variant="quiet"
                    size="sm"
                    onClick={() => {
                        setBackup((current) => !current)
                        setCode('')
                        setError(null)
                    }}
                >
                    {backup ? 'Use the authenticator app' : 'Use a backup code'}
                </Button>
                <Button variant="quiet" size="sm" onClick={onBack}>
                    Use a different account
                </Button>
            </div>
        </form>
    )
}

/**
 * The identity providers an administrator configured (`SEC-080`).
 *
 * The list is public on purpose: the sign-in screen has no session yet, and it must render the right buttons without
 * learning a client id, an endpoint or a secret. A provider is only a `signIn.social` key; Better Auth owns the state,
 * PKCE and callback.
 */
function SsoButtons({
    destination,
    onError,
}: {
    destination: string
    onError: (message: string) => void
}) {
    const providers = usePublicSsoProviders()
    const [pending, setPending] = useState<string | null>(null)

    if (providers.data === undefined || providers.data.items.length === 0) {
        return null
    }

    return (
        <div className="space-y-3">
            <div className="flex items-center gap-3">
                <span className="bg-border h-px flex-1" />
                <span className="text-muted-foreground text-xs uppercase">
                    or
                </span>
                <span className="bg-border h-px flex-1" />
            </div>
            {providers.data.items.map((provider) => (
                <Button
                    key={provider.providerId}
                    size="lg"
                    className="w-full"
                    iconStart={<KeyRound aria-hidden className="size-4" />}
                    loading={pending === provider.providerId}
                    onClick={() => {
                        setPending(provider.providerId)
                        void authClient.signIn
                            .social({
                                provider: provider.providerId,
                                callbackURL: destination,
                            })
                            .then((result) => {
                                if (result.error) {
                                    onError(socialFailure(result.error))
                                }
                            })
                            .catch(() => {
                                onError(
                                    'Could not reach the server to start the sign-in. Check your connection and try again.'
                                )
                            })
                            .finally(() => {
                                setPending(null)
                            })
                    }}
                >
                    Continue with {provider.name}
                </Button>
            ))}
        </div>
    )
}

export function SignInForm({ next }: { next: Route }) {
    const router = useRouter()
    const { data: session } = useSession()
    const [error, setError] = useState<string | null>(null)
    const [busy, setBusy] = useState(false)
    const [passkeyBusy, setPasskeyBusy] = useState(false)
    const [needsCode, setNeedsCode] = useState(false)

    // A session already exists: this page must not mint a second one.
    useEffect(() => {
        if (session) router.replace(next)
    }, [session, next, router])

    // Uncontrolled on purpose: the form reads its own fields on submit, so it
    // works the instant it paints, even before hydration has finished.
    async function onSubmit(event: SyntheticEvent<HTMLFormElement>) {
        event.preventDefault()
        const form = new FormData(event.currentTarget)
        const emailEntry = form.get('email')
        const passwordEntry = form.get('password')
        const email = typeof emailEntry === 'string' ? emailEntry.trim() : ''
        const password = typeof passwordEntry === 'string' ? passwordEntry : ''
        if (!email || !password) {
            setError('Enter your email and password.')
            return
        }
        setBusy(true)
        setError(null)
        try {
            const result = await authClient.signIn.email({ email, password })
            if (result.error) {
                setError(signInFailure(result.error))
                return
            }
            if (
                'twoFactorRedirect' in result.data &&
                result.data.twoFactorRedirect === true
            ) {
                setNeedsCode(true)
                return
            }
            router.replace(next)
        } catch {
            setError(
                'Could not reach the server. Check your connection and try again.'
            )
        } finally {
            setBusy(false)
        }
    }

    async function withPasskey() {
        setPasskeyBusy(true)
        setError(null)
        try {
            const result = await authClient.signIn.passkey()
            if (result.error) {
                setError(
                    'The passkey was not accepted. Try again, or sign in with your password.'
                )
                return
            }
            router.replace(next)
        } catch {
            setError(
                'The passkey check did not finish. Try again, or sign in with your password.'
            )
        } finally {
            setPasskeyBusy(false)
        }
    }

    if (session) {
        return (
            <p className="text-muted-foreground">
                You are already signed in. Taking you to the page you asked for…
            </p>
        )
    }

    if (needsCode) {
        return (
            <CodeForm
                destination={next}
                onBack={() => {
                    setNeedsCode(false)
                }}
            />
        )
    }

    return (
        <div className="space-y-5">
            <form
                method="post"
                onSubmit={(event) => void onSubmit(event)}
                className="space-y-5"
            >
                <Field label="Email">
                    <TextInput
                        name="email"
                        type="email"
                        autoComplete="username webauthn"
                        required
                    />
                </Field>
                <Field label="Password">
                    <PasswordInput
                        name="password"
                        autoComplete="current-password webauthn"
                        required
                    />
                </Field>
                {error ? (
                    <InlineAlert tone="danger" title="Couldn’t sign in">
                        {error}
                    </InlineAlert>
                ) : null}
                <Button
                    type="submit"
                    variant="primary"
                    size="lg"
                    className="w-full"
                    loading={busy}
                    disabled={passkeyBusy}
                >
                    {busy ? 'Signing in…' : 'Sign in'}
                </Button>
            </form>
            <Button
                size="lg"
                className="w-full"
                iconStart={<Fingerprint aria-hidden className="size-4" />}
                loading={passkeyBusy}
                disabled={busy}
                onClick={() => void withPasskey()}
            >
                Sign in with a passkey
            </Button>
            <SsoButtons destination={next} onError={setError} />
        </div>
    )
}
