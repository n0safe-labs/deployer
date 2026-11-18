'use client'

import { useRouter } from 'next/navigation'
import * as React from 'react'

import { Button } from '@n0safe-labs/ui/components/shadcn/button'
import { Checkbox } from '@n0safe-labs/ui/components/shadcn/checkbox'
import { Input } from '@n0safe-labs/ui/components/shadcn/input'

import redirect from '@/actions/redirect'
import { Form, FormField } from '@/components/forms'
import { useSetupState } from '@/domains/setup/hooks'
import { authClient } from '@/lib/auth'
import { setupDestinationUrl } from '@/lib/setup-url'
import { PageTimingLogger } from '@/lib/timing'
import { AuthChallenge, AuthReset } from '@/routes'

import { AuthAlert } from '../_components/auth-alert'
import { AuthDoor, AuthOr } from '../_components/auth-door'
import { PasswordInput } from '../_components/password-input'
import { demoCredentialsEnabled } from '../_utils/dev-only'
import {
    clearUrlSearchParam,
    getPostSignInTarget,
    readRequestedReturnTarget,
    useRequestedReturnTarget,
    useUrlError,
} from '../_utils/url'
import {
    emailProblem,
    requiredPasswordProblem,
} from '../_utils/validate'

import { DevDemoCredentials } from './_components/dev-demo-credentials'
import { PasskeySignInButton } from './_components/passkey-button'

/** Demo credentials need their own explicit opt-in (WEB-024). */
const SHOW_DEMO_CREDENTIALS = demoCredentialsEnabled()

/**
 * Fresh installs have no account yet, so the door hands over to setup. A
 * deferred leaf: the form itself stays in the static shell.
 */
function SetupGate() {
    const router = useRouter()
    const { data: setupStatus } = useSetupState()

    React.useEffect(() => {
        if (setupStatus?.needsSetup) {
            router.replace(
                setupDestinationUrl({
                    redirectTo: readRequestedReturnTarget(),
                })
            )
        }
    }, [setupStatus, router])

    if (!setupStatus?.needsSetup) return null
    return (
        <p className="text-muted-foreground text-sm" role="status">
            Redirecting to setup…
        </p>
    )
}

/**
 * Sign in — the door.
 *
 * Passkey first (conditional UI), then email and password. The second factor
 * lives at `/auth/challenge`: when Better Auth answers `twoFactorRedirect` this
 * page navigates there with the same `returnTo`, so a refresh or a phone that
 * locked mid-flow resumes instead of dropping back to the password form.
 *
 * `?error=CODE` is read after mount (it lives in `window.location`, which SSR
 * does not have) and rendered through the one copy table.
 */
export default function SignInPage() {
    const router = useRouter()
    const [email, setEmail] = React.useState('')
    const [password, setPassword] = React.useState('')
    const [remember, setRemember] = React.useState(true)
    const [pending, setPending] = React.useState(false)
    const [alert, setAlert] = React.useState<string | null>(null)

    // Derived from the URL through an external store: `undefined` on the server
    // and on the first client pass, so both renders agree.
    const returnTo = useRequestedReturnTarget()
    const urlError = useUrlError()
    const shownAlert = alert ?? urlError

    const submit = async () => {
        clearUrlSearchParam('error')
        if (
            emailProblem(email) !== null ||
            requiredPasswordProblem(password) !== null
        ) {
            return
        }
        setAlert(null)
        setPending(true)
        try {
            const result = await authClient.signIn.email({
                email: email.trim(),
                password,
                rememberMe: remember,
            })

            if (result.error) {
                setAlert(result.error.code ?? 'UNKNOWN')
                return
            }

            // No session: the account proved its password and still owes the
            // second factor. The route owns that state, not this component.
            if (
                'twoFactorRedirect' in result.data &&
                result.data.twoFactorRedirect === true
            ) {
                router.replace(
                    AuthChallenge({}, { returnTo: readRequestedReturnTarget() })
                )
                return
            }

            await redirect(getPostSignInTarget())
        } catch {
            setAlert('NETWORK')
        } finally {
            setPending(false)
        }
    }

    return (
        <AuthDoor
            eyebrow="Sign in"
            title="Deployer"
            description={
                returnTo
                    ? `Sign in to continue to ${returnTo}`
                    : 'Sign in to manage the projects, services and nodes on this server.'
            }
            footer={
                <>
                    <p>
                        No account? An administrator of this server creates
                        one.
                    </p>
                    <p>
                        Locked out? An administrator can issue a temporary
                        password.
                    </p>
                </>
            }
        >
            <React.Suspense fallback={null}>
                <SetupGate />
            </React.Suspense>

            <PasskeySignInButton onError={setAlert} />

            <AuthOr />

            <Form
                onSubmit={() => void submit()}
                pending={pending}
                className="space-y-5"
            >
                <FormField
                    label="Email address"
                    required
                    validate={(value) =>
                        value === ''
                            ? 'Enter your email address.'
                            : emailProblem(value)
                    }
                >
                    <Input
                        type="email"
                        autoComplete="username webauthn"
                        autoFocus
                        placeholder="you@example.com"
                        className="h-11"
                        value={email}
                        onChange={(event) => {
                            setEmail(event.target.value)
                        }}
                    />
                </FormField>

                <div className="space-y-1.5">
                    <FormField
                        label="Password"
                        required
                        validate={requiredPasswordProblem}
                    >
                        <PasswordInput
                            autoComplete="current-password"
                            className="h-11"
                            value={password}
                            onChange={(event) => {
                                setPassword(event.target.value)
                            }}
                        />
                    </FormField>
                    <p className="text-right text-xs">
                        <AuthReset.Link className="text-muted-foreground hover:text-foreground underline-offset-2 hover:underline">
                            Forgot password?
                        </AuthReset.Link>
                    </p>
                </div>

                <label className="flex items-center gap-2 text-[13px]">
                    <Checkbox
                        checked={remember}
                        onCheckedChange={(checked) => {
                            setRemember(checked === true)
                        }}
                    />
                    Stay signed in on this device — 30 days
                </label>

                <AuthAlert code={shownAlert} />

                <Button
                    type="submit"
                    className="h-12 w-full text-base"
                    disabled={pending}
                >
                    {pending ? 'Signing in…' : 'Sign in'}
                </Button>

                {SHOW_DEMO_CREDENTIALS ? <DevDemoCredentials /> : null}
            </Form>

            <PageTimingLogger pageName="Sign In" />
        </AuthDoor>
    )
}
