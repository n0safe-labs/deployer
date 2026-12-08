'use client'

import { Fingerprint, KeyRound } from 'lucide-react'
import { useRouter, useSearchParams } from 'next/navigation'
import { Suspense, useState, type SyntheticEvent } from 'react'

import {
    Button,
    Checkbox,
    Field,
    InlineAlert,
    Logo,
    TextInput,
} from '@deployer/ui/dashboard'

import { PasswordInput } from '@/components/password-input'
import { usePublicSsoProviders } from '@/domains/identity-sso/hooks'
import { authClient } from '@/lib/auth'

/** Where to go once signed in: a path inside this app, never another site. */
function useDestination(): string {
    const next = useSearchParams().get('next') ?? '/'
    return next.startsWith('/') && !next.startsWith('//') ? next : '/'
}

/**
 * The second step, for an account with two-factor on: the password was right, the session starts
 * once a code from the authenticator app (or one saved backup code) is accepted.
 */
function CodeForm({
    destination,
    onBack,
}: {
    destination: string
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
function SsoButtons({ destination }: { destination: string }) {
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

function SignInForm() {
    const router = useRouter()
    const destination = useDestination()
    const [error, setError] = useState<string | null>(null)
    const [busy, setBusy] = useState(false)
    const [passkeyBusy, setPasskeyBusy] = useState(false)
    const [needsCode, setNeedsCode] = useState(false)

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
        const result = await authClient.signIn.email({ email, password })
        setBusy(false)
        if (result.error) {
            setError('That email and password don’t match an account here.')
            return
        }
        if (
            'twoFactorRedirect' in result.data &&
            result.data.twoFactorRedirect === true
        ) {
            setNeedsCode(true)
            return
        }
        router.replace(destination)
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
            router.replace(destination)
        } catch {
            setError(
                'The passkey check did not finish. Try again, or sign in with your password.'
            )
        } finally {
            setPasskeyBusy(false)
        }
    }

    if (needsCode) {
        return (
            <CodeForm
                destination={destination}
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
            <SsoButtons destination={destination} />
        </div>
    )
}

export default function SignInPage() {
    return (
        <div className="grid min-h-dvh md:grid-cols-[minmax(0,5fr)_minmax(0,6fr)]">
            <div className="bg-sidebar text-sidebar-foreground hidden flex-col justify-between p-10 md:flex">
                <Logo tone="on-ink" className="h-8" />
                <p className="font-display text-sidebar-primary max-w-[14ch] text-5xl leading-[1.05] font-semibold">
                    Ship it. Watch it land.
                </p>
            </div>
            <div className="grid place-items-center px-6 py-12">
                <div className="w-full max-w-sm space-y-8">
                    <div className="space-y-1">
                        <h1 className="font-display text-[28px] leading-8 font-bold">
                            Sign in
                        </h1>
                        <p className="text-muted-foreground">
                            Use the account an administrator created for you, or
                            the invitation you accepted.
                        </p>
                    </div>
                    <Suspense>
                        <SignInForm />
                    </Suspense>
                </div>
            </div>
        </div>
    )
}
