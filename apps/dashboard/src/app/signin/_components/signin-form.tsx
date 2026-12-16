'use client'

import { Fingerprint, KeyRound } from 'lucide-react'
import type { Route } from 'next'
import { useRouter } from 'next/navigation'
import {
    useEffect,
    useState,
    useSyncExternalStore,
    type SyntheticEvent,
} from 'react'

import {
    Button,
    Checkbox,
    Field,
    InlineAlert,
    TextInput,
} from '@deployer/ui/dashboard'

import { PasswordInput } from '@/components/forms/password-input'
import {
    AUTH_RATE_LIMIT_WINDOW_SECONDS,
    authFailureCode,
    authFailureCopy,
    type AuthFailureCode,
} from '@/domains/identity-security/auth-errors'
import { passkeySupport } from '@/domains/identity-security/passkey'
import { RECOVERY_COPY } from '@/domains/identity-security/recovery-copy'
import { usePublicSsoProviders } from '@/domains/identity-sso/hooks'
import { useT } from '@/i18n/provider'
import { authClient, useSession } from '@/lib/auth'
import { PASSWORD_MAX, PASSWORD_MIN } from '@/lib/auth/password'

import { ssoSignInHref } from './sso-signin'

const subscribeToPasskeySupport = () => () => undefined

/**
 * The one rendering for an auth failure: title, explanation and next step all
 * come from the shared failure table (`@/domains/identity-security/auth-errors`).
 * A provider string is never shown — the code is the fact, the message is not.
 */
function FailureAlert({
    failure,
    tone = 'danger',
}: {
    failure: AuthFailureCode
    tone?: 'danger' | 'info' | 'warn'
}) {
    const t = useT()
    const copy = authFailureCopy(failure)
    const params = {
        seconds: AUTH_RATE_LIMIT_WINDOW_SECONDS,
        min: PASSWORD_MIN,
        max: PASSWORD_MAX,
    }
    return (
        <InlineAlert tone={tone} title={t(copy.titleKey)}>
            <>
                <p>{t(copy.explanationKey, params)}</p>
                <p className="font-medium">{t(copy.nextStepKey, params)}</p>
            </>
        </InlineAlert>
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
    const t = useT()
    const router = useRouter()
    const [backup, setBackup] = useState(false)
    const [code, setCode] = useState('')
    const [trust, setTrust] = useState(false)
    const [localError, setLocalError] = useState<string | null>(null)
    const [failure, setFailure] = useState<AuthFailureCode | null>(null)
    const [busy, setBusy] = useState(false)

    async function onSubmit(event: SyntheticEvent<HTMLFormElement>) {
        event.preventDefault()
        const value = backup ? code.trim() : code.replace(/[\s-]/g, '')
        if (value === '') {
            setLocalError(
                backup
                    ? t('signin.errorEnterBackupCode')
                    : t('signin.errorEnterCode')
            )
            setFailure(null)
            return
        }
        setBusy(true)
        setLocalError(null)
        setFailure(null)
        try {
            const result = backup
                ? await authClient.twoFactor.verifyBackupCode({ code: value })
                : await authClient.twoFactor.verifyTotp({
                      code: value,
                      trustDevice: trust,
                  })
            if (result.error) {
                setFailure(authFailureCode(result.error))
                return
            }
            router.replace(destination)
        } catch {
            setFailure('provider-unavailable')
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
            <FailureAlert failure="two-factor-required" tone="info" />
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
            {localError ? (
                <InlineAlert tone="danger" title={localError} />
            ) : null}
            {failure ? <FailureAlert failure={failure} /> : null}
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
                        setLocalError(null)
                        setFailure(null)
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
    onError: (failure: AuthFailureCode) => void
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
                        const href = ssoSignInHref(
                            provider,
                            destination,
                            window.location.origin
                        )
                        setPending(provider.providerId)
                        if (href !== null) {
                            // Full navigation: the IdP sets up state on its own response.
                            window.location.assign(href)
                            return
                        }
                        void authClient.signIn
                            .social({
                                provider: provider.providerId,
                                callbackURL: destination,
                            })
                            .then((result) => {
                                if (result.error) {
                                    onError(authFailureCode(result.error))
                                }
                            })
                            .catch(() => {
                                onError('provider-unavailable')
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

export function SignInForm({
    next,
    initialFailure = null,
}: {
    next: Route
    initialFailure?: AuthFailureCode | null
}) {
    const t = useT()
    const router = useRouter()
    const { data: session } = useSession()
    const [failure, setFailure] = useState<AuthFailureCode | null>(
        initialFailure
    )
    const [credentialsError, setCredentialsError] = useState(false)
    const [remember, setRemember] = useState(true)
    const [busy, setBusy] = useState(false)
    const [passkeyBusy, setPasskeyBusy] = useState(false)
    const [needsCode, setNeedsCode] = useState(false)
    // 'unknown' until hydration: the password form must render identically on
    // the server and before hydration, so support is only read after mount.
    const support = useSyncExternalStore(
        subscribeToPasskeySupport,
        () =>
            passkeySupport(typeof window === 'undefined' ? undefined : window),
        () => 'unknown' as const
    )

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
            setCredentialsError(true)
            setFailure(null)
            return
        }
        setBusy(true)
        setCredentialsError(false)
        setFailure(null)
        try {
            const result = await authClient.signIn.email({
                email,
                password,
                rememberMe: remember,
            })
            if (result.error) {
                setFailure(authFailureCode(result.error))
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
            setFailure('provider-unavailable')
        } finally {
            setBusy(false)
        }
    }

    async function withPasskey() {
        setPasskeyBusy(true)
        setCredentialsError(false)
        setFailure(null)
        try {
            const result = await authClient.signIn.passkey()
            if (result.error) {
                setFailure(authFailureCode(result.error))
                return
            }
            router.replace(next)
        } catch {
            setFailure('provider-unavailable')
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
            {failure ? <FailureAlert failure={failure} /> : null}
            {support === 'available' ? (
                <>
                    <div className="space-y-3">
                        <Button
                            type="button"
                            variant="primary"
                            size="lg"
                            className="w-full"
                            iconStart={
                                <Fingerprint aria-hidden className="size-4" />
                            }
                            loading={passkeyBusy}
                            disabled={busy}
                            onClick={() => void withPasskey()}
                        >
                            {t('signin.signInWithPasskey')}
                        </Button>
                        <p className="text-muted-foreground text-sm">
                            {t('signin.passkeyDescription')}
                        </p>
                    </div>
                    <div className="flex items-center gap-3">
                        <span className="bg-border h-px flex-1" />
                        <span className="text-muted-foreground text-xs uppercase">
                            {t('signin.passwordFallback')}
                        </span>
                        <span className="bg-border h-px flex-1" />
                    </div>
                </>
            ) : support === 'unsupported' ? (
                <FailureAlert failure="passkey-unsupported" />
            ) : null}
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
                <a
                    href="/forgot-password"
                    className="text-primary w-fit text-sm font-medium hover:underline"
                >
                    {RECOVERY_COPY.forgotLink}
                </a>
                <Checkbox
                    checked={remember}
                    onCheckedChange={setRemember}
                    label={t('signin.rememberDevice')}
                    description={t('signin.rememberDeviceDescription')}
                />
                {credentialsError ? (
                    <InlineAlert
                        tone="danger"
                        title={t('signin.errorEnterCredentials')}
                    />
                ) : null}
                <Button
                    type="submit"
                    // One primary per screen: the passkey CTA is above when this browser supports it.
                    variant={support === 'available' ? 'secondary' : 'primary'}
                    size="lg"
                    className="w-full"
                    loading={busy}
                    disabled={passkeyBusy}
                >
                    {busy ? t('signin.signingIn') : t('signin.signIn')}
                </Button>
            </form>
            <SsoButtons
                destination={next}
                onError={(code) => {
                    setCredentialsError(false)
                    setFailure(code)
                }}
            />
        </div>
    )
}
