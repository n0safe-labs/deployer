'use client'

import { KeyRound } from 'lucide-react'
import Link from 'next/link'
import { useEffect, useRef, useState, type SyntheticEvent } from 'react'

import {
    Button,
    Field,
    InlineAlert,
    KeyValueList,
    Logo,
    TextInput,
} from '@deployer/ui/dashboard'

import { authClient } from '@/lib/auth'
import { Device, Signin } from '@/routes'

type Status =
    | 'checking'
    | 'check-failed'
    | 'signed-out'
    | 'ready'
    | 'review'
    | 'approved'
    | 'denied'

interface ClaimedDevice {
    readonly userCode: string
    readonly clientId: string | null
    readonly scope: string | null
}

interface DeviceFailure {
    readonly message?: string | undefined
}

/** Name the failures the device flow actually returns instead of echoing a generic one. */
function deviceProblem(error: DeviceFailure | undefined): string {
    const message = error?.message ?? ''
    const lower = message.toLowerCase()
    if (lower.includes('expired')) {
        return 'That code expired. Run deployer login again to get a new one.'
    }
    if (lower.includes('not claimed')) {
        return 'The code was not claimed by this account. Enter it again and continue before approving.'
    }
    if (lower.includes('already') || lower.includes('processed')) {
        return 'That code was already approved or denied. Run deployer login again if you need a new one.'
    }
    if (
        lower.includes('invalid') ||
        lower.includes('not found') ||
        lower.includes('user code')
    ) {
        return 'That code was not recognised. Check the code the CLI printed and try again.'
    }
    return message === '' ? 'The device code was not accepted.' : message
}

/**
 * The browser half of the CLI device flow (RFC 8628).
 *
 * `deployer login` prints a short user code. The operator signs in here and
 * approves it; the CLI polls `/api/auth/device/token` and stores the bearer
 * credential. Better Auth stamps the code with the signed-in user only on
 * `GET /device?user_code=`, and both approve and deny reject an unclaimed code:
 * this page therefore looks the code up and shows the requesting client before
 * it offers the decision.
 */
export default function DevicePage() {
    const [code, setCode] = useState('')
    const [status, setStatus] = useState<Status>('checking')
    const [attempt, setAttempt] = useState(0)
    const [claimed, setClaimed] = useState<ClaimedDevice | null>(null)
    const [error, setError] = useState<string | null>(null)
    const [busy, setBusy] = useState(false)
    const codeRef = useRef<HTMLInputElement>(null)

    useEffect(() => {
        if (status !== 'ready') return
        codeRef.current?.focus({ preventScroll: true })
    }, [status])

    useEffect(() => {
        let cancelled = false
        void authClient
            .getSession()
            .then((result: { data?: { session?: unknown } | null }) => {
                if (cancelled) return
                setStatus(
                    result.data?.session === undefined ? 'signed-out' : 'ready'
                )
            })
            .catch(() => {
                if (cancelled) return
                setStatus('check-failed')
            })
        return () => {
            cancelled = true
        }
    }, [attempt])

    async function claim(event: SyntheticEvent<HTMLFormElement>) {
        event.preventDefault()
        const userCode = code.trim()
        if (userCode.length === 0) {
            setError('Enter the code the CLI printed.')
            return
        }
        setBusy(true)
        setError(null)
        try {
            const result = await authClient.$fetch(
                `/device?user_code=${encodeURIComponent(userCode)}`,
                { method: 'GET' }
            )
            if (result.error) {
                setError(deviceProblem(result.error))
                return
            }
            const payload = result.data as {
                status?: string
                client_id?: string | null
                scope?: string | null
            } | null
            if (
                payload?.status === 'approved' ||
                payload?.status === 'denied'
            ) {
                setStatus(payload.status)
                return
            }
            setClaimed({
                userCode,
                clientId: payload?.client_id ?? null,
                scope: payload?.scope ?? null,
            })
            setStatus('review')
        } catch {
            setError(
                'Could not reach the server. Check your connection and try again.'
            )
        } finally {
            setBusy(false)
        }
    }

    async function decide(decision: 'approve' | 'deny') {
        if (claimed === null) return
        setBusy(true)
        setError(null)
        try {
            const response = await authClient.$fetch(`/device/${decision}`, {
                method: 'POST',
                body: { userCode: claimed.userCode },
            })
            if (response.error) {
                setError(deviceProblem(response.error))
                return
            }
            setStatus(decision === 'approve' ? 'approved' : 'denied')
        } catch {
            setError(
                'Could not reach the server. Check your connection and try again.'
            )
        } finally {
            setBusy(false)
        }
    }

    return (
        <main className="bg-background flex min-h-dvh items-center justify-center px-5 py-16">
            <div className="bg-card w-full max-w-md rounded-xl border p-7 shadow-sm">
                <Logo />

                {status === 'checking' ? (
                    <p className="text-muted-foreground mt-6 text-sm">
                        Checking your session…
                    </p>
                ) : null}

                {status === 'check-failed' ? (
                    <div className="mt-6 space-y-4">
                        <div>
                            <h1 className="text-xl font-semibold">
                                The session could not be checked
                            </h1>
                            <p className="text-muted-foreground mt-2 text-sm">
                                The server did not answer. Check your connection
                                and try again.
                            </p>
                        </div>
                        <Button
                            className="w-full"
                            onClick={() => {
                                setStatus('checking')
                                setAttempt((value) => value + 1)
                            }}
                        >
                            Check again
                        </Button>
                    </div>
                ) : null}

                {status === 'signed-out' ? (
                    <div className="mt-6 space-y-4">
                        <div>
                            <h1 className="text-xl font-semibold">
                                Sign in to approve the CLI
                            </h1>
                            <p className="text-muted-foreground mt-2 text-sm">
                                The device code is approved by an account on
                                this platform. Sign in first, then come back to
                                this page.
                            </p>
                        </div>
                        <Button asChild className="w-full">
                            <Link href={Signin(undefined, { next: Device() })}>
                                Sign in
                            </Link>
                        </Button>
                    </div>
                ) : null}

                {status === 'ready' ? (
                    <form
                        className="mt-6 space-y-5"
                        onSubmit={(event) => void claim(event)}
                    >
                        <div>
                            <div className="bg-muted mb-4 flex size-10 items-center justify-center rounded-full">
                                <KeyRound className="size-5" aria-hidden />
                            </div>
                            <h1 className="text-xl font-semibold">
                                Approve the CLI login
                            </h1>
                            <p className="text-muted-foreground mt-2 text-sm">
                                Enter the code printed by{' '}
                                <code className="bg-muted rounded px-1 py-0.5 text-xs">
                                    deployer login
                                </code>
                                . Continuing claims the code for your account
                                and shows what is asking; approving then gives
                                that CLI a session for your account until it
                                expires.
                            </p>
                        </div>

                        <Field label="Device code">
                            <TextInput
                                ref={codeRef}
                                id="device-code"
                                value={code}
                                onChange={(event) => {
                                    setCode(event.target.value.toUpperCase())
                                }}
                                placeholder="ABCD-1234"
                                autoComplete="one-time-code"
                            />
                        </Field>

                        {error !== null ? (
                            <InlineAlert tone="danger">{error}</InlineAlert>
                        ) : null}

                        <Button
                            type="submit"
                            disabled={busy}
                            className="w-full"
                        >
                            {busy ? 'Checking…' : 'Continue'}
                        </Button>
                    </form>
                ) : null}

                {status === 'review' && claimed !== null ? (
                    <div className="mt-6 space-y-5">
                        <div>
                            <h1 className="text-xl font-semibold">
                                Approve this CLI login?
                            </h1>
                            <p className="text-muted-foreground mt-2 text-sm">
                                The code is now claimed by your account. Check
                                the requesting client and scope before deciding.
                            </p>
                        </div>

                        <KeyValueList
                            items={[
                                {
                                    label: 'Code',
                                    value: claimed.userCode,
                                    mono: true,
                                },
                                {
                                    label: 'Client',
                                    value: claimed.clientId ?? 'Not reported',
                                    mono: claimed.clientId !== null,
                                },
                                {
                                    label: 'Scope',
                                    value: claimed.scope ?? 'Not reported',
                                    mono: claimed.scope !== null,
                                },
                            ]}
                        />

                        {error !== null ? (
                            <InlineAlert tone="danger">{error}</InlineAlert>
                        ) : null}

                        <div className="flex gap-3">
                            <Button
                                disabled={busy}
                                className="flex-1"
                                onClick={() => void decide('approve')}
                            >
                                {busy ? 'Approving…' : 'Approve'}
                            </Button>
                            <Button
                                variant="secondary"
                                disabled={busy}
                                onClick={() => void decide('deny')}
                            >
                                Deny
                            </Button>
                        </div>
                        <Button
                            variant="quiet"
                            size="sm"
                            disabled={busy}
                            onClick={() => {
                                setClaimed(null)
                                setError(null)
                                setStatus('ready')
                            }}
                        >
                            Use a different code
                        </Button>
                    </div>
                ) : null}

                {status === 'approved' ? (
                    <div className="mt-6 space-y-4">
                        <h1 className="text-xl font-semibold">CLI approved</h1>
                        <p className="text-muted-foreground text-sm">
                            Return to the terminal. The login will finish on its
                            own; you can close this tab.
                        </p>
                    </div>
                ) : null}

                {status === 'denied' ? (
                    <div className="mt-6 space-y-4">
                        <h1 className="text-xl font-semibold">CLI denied</h1>
                        <p className="text-muted-foreground text-sm">
                            The device code was denied. The terminal will report
                            that the login was denied.
                        </p>
                    </div>
                ) : null}
            </div>
        </main>
    )
}
