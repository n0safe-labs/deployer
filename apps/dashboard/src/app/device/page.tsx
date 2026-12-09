'use client'

import { KeyRound } from 'lucide-react'
import Link from 'next/link'
import { useEffect, useState, type SyntheticEvent } from 'react'

import {
    Button,
    Field,
    InlineAlert,
    Logo,
    TextInput,
} from '@deployer/ui/dashboard'

import { authClient } from '@/lib/auth'

type Status =
    'checking' | 'check-failed' | 'signed-out' | 'ready' | 'approved' | 'denied'

/**
 * The browser half of the CLI device flow (RFC 8628).
 *
 * `deployer login` prints a short user code. The operator signs in here and
 * approves it; the CLI polls `/api/auth/device/token` and stores the bearer
 * credential. Without this page the device grant can start but never finish.
 */
export default function DevicePage() {
    const [code, setCode] = useState('')
    const [status, setStatus] = useState<Status>('checking')
    const [attempt, setAttempt] = useState(0)
    const [error, setError] = useState<string | null>(null)
    const [busy, setBusy] = useState(false)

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

    async function submit(decision: 'approve' | 'deny', event: SyntheticEvent) {
        event.preventDefault()
        const userCode = code.trim()
        if (userCode.length === 0) {
            setError('Enter the code the CLI printed.')
            return
        }
        setBusy(true)
        setError(null)
        try {
            // RFC 8628: the approval binds the code to the signed-in user.
            // Better Auth's GET /device is what writes that claim, and both
            // POST /device/approve and /device/deny reject a code nobody has
            // claimed (DEVICE_CODE_NOT_CLAIMED). Verify first, then decide.
            const claim = await authClient.$fetch(
                `/device?user_code=${encodeURIComponent(userCode)}`,
                { method: 'GET' }
            )
            if (claim.error) {
                setError(claim.error.message ?? 'The code was not accepted.')
                return
            }
            const claimedStatus = (
                claim.data as { status?: string } | null | undefined
            )?.status
            if (claimedStatus === 'approved' || claimedStatus === 'denied') {
                setStatus(claimedStatus)
                return
            }

            const response = await authClient.$fetch(`/device/${decision}`, {
                method: 'POST',
                body: { userCode },
            })
            if (response.error) {
                setError(response.error.message ?? 'The code was not accepted.')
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
                            <Link href="/signin?next=/device">Sign in</Link>
                        </Button>
                    </div>
                ) : null}

                {status === 'ready' ? (
                    <form
                        className="mt-6 space-y-5"
                        onSubmit={(event) => void submit('approve', event)}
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
                                . Approving gives that CLI a session for your
                                account until it expires.
                            </p>
                        </div>

                        <Field label="Device code">
                            <TextInput
                                id="device-code"
                                value={code}
                                onChange={(event) => {
                                    setCode(event.target.value.toUpperCase())
                                }}
                                placeholder="ABCD-1234"
                                autoComplete="one-time-code"
                                autoFocus
                            />
                        </Field>

                        {error !== null ? (
                            <InlineAlert tone="danger">{error}</InlineAlert>
                        ) : null}

                        <div className="flex gap-3">
                            <Button
                                type="submit"
                                disabled={busy}
                                className="flex-1"
                            >
                                {busy ? 'Approving…' : 'Approve'}
                            </Button>
                            <Button
                                type="button"
                                variant="secondary"
                                disabled={busy}
                                onClick={(event) => void submit('deny', event)}
                            >
                                Deny
                            </Button>
                        </div>
                    </form>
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
