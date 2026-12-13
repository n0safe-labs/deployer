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
import { useT } from '@/i18n/provider'
import { authClient, useSession } from '@/lib/auth'

import type { Translator } from '@/i18n/translate'

interface AuthFailure {
    status?: number | undefined
    message?: string | undefined
}

/** The status is the fact; the message is only a fallback for an unknown code. */
function signInFailure(error: AuthFailure | undefined, t: Translator): string {
    if (error?.status === 429) {
        return t('signin.errorTooManyAttempts')
    }
    if (error?.status === 403) {
        return t('signin.errorRefused')
    }
    if (error?.status === 400 || error?.status === 401) {
        return t('signin.errorMismatch')
    }
    if (error?.status === undefined) {
        return t('signin.errorUnreachable')
    }
    return error.message ?? t('signin.errorFallback')
}

function socialFailure(error: AuthFailure | undefined, t: Translator): string {
    if (error?.status === undefined) {
        return t('signin.errorSocialUnreachable')
    }
    return error.message ?? t('signin.errorSocialStart')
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
    const t = useT()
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
                    ? t('signin.errorEnterBackupCode')
                    : t('signin.errorEnterCode')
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
                        ? t('signin.errorBackupRejected')
                        : t('signin.errorCodeRejected')
                )
                return
            }
            router.replace(destination)
        } catch {
            setError(t('signin.errorUnreachable'))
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
                label={
                    backup
                        ? t('signin.backupCodeLabel')
                        : t('signin.authenticatorCodeLabel')
                }
                hint={
                    backup
                        ? t('signin.backupCodeHint')
                        : t('signin.authenticatorCodeHint')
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
                    label={t('signin.trustDeviceLabel')}
                    description={t('signin.trustDeviceDescription')}
                />
            )}
            {error ? (
                <InlineAlert tone="danger" title={t('signin.couldntTitle')}>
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
                {busy ? t('signin.checking') : t('signin.verifyAndSignIn')}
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
                    {backup
                        ? t('signin.useAuthenticatorApp')
                        : t('signin.useBackupCode')}
                </Button>
                <Button variant="quiet" size="sm" onClick={onBack}>
                    {t('signin.useDifferentAccount')}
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
    const t = useT()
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
                    {t('signin.or')}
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
                                    onError(socialFailure(result.error, t))
                                }
                            })
                            .catch(() => {
                                onError(t('signin.errorSocialUnreachable'))
                            })
                            .finally(() => {
                                setPending(null)
                            })
                    }}
                >
                    {t('signin.continueWith', { provider: provider.name })}
                </Button>
            ))}
        </div>
    )
}

export function SignInForm({ next }: { next: Route }) {
    const t = useT()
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
            setError(t('signin.errorEnterCredentials'))
            return
        }
        setBusy(true)
        setError(null)
        try {
            const result = await authClient.signIn.email({ email, password })
            if (result.error) {
                setError(signInFailure(result.error, t))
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
            setError(t('signin.errorUnreachable'))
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
                setError(t('signin.errorPasskeyRejected'))
                return
            }
            router.replace(next)
        } catch {
            setError(t('signin.errorPasskeyUnfinished'))
        } finally {
            setPasskeyBusy(false)
        }
    }

    if (session) {
        return (
            <p className="text-muted-foreground">
                {t('signin.alreadySignedIn')}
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
                <Field label={t('signin.emailLabel')}>
                    <TextInput
                        name="email"
                        type="email"
                        autoComplete="username webauthn"
                        required
                    />
                </Field>
                <Field label={t('signin.passwordLabel')}>
                    <PasswordInput
                        name="password"
                        autoComplete="current-password webauthn"
                        required
                    />
                </Field>
                {error ? (
                    <InlineAlert tone="danger" title={t('signin.couldntTitle')}>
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
                    {busy ? t('signin.signingIn') : t('signin.signIn')}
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
                {t('signin.signInWithPasskey')}
            </Button>
            <SsoButtons destination={next} onError={setError} />
        </div>
    )
}
