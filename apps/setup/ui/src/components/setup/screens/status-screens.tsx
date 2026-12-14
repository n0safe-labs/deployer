import { useEffect, useState, type SyntheticEvent } from 'react'

import { normalizePairingCode } from '@deployer/setup-e2e'
import {
    Button,
    Field,
    InlineAlert,
    PageFrame,
    PageHeader,
    Panel,
    ReadError,
    Spinner,
    StatusMark,
    TextInput,
} from '@deployer/ui/dashboard'

import { signInWithEmail } from '@/lib/auth'
import { markSetupComplete } from '@/lib/complete'
import { getErrorMessage } from '@/lib/errors'
import { resolvePostSetupRedirect } from '@/lib/redirect-target'
import type { SetupRuntimeConfig } from '@/runtime-config'
import { useSetupSessionContext } from '@/session/session-context'
import type {
    SetupDestinationView,
    SetupSnapshot,
} from '@/transport/session-channel'

/**
 * Shown until the session has answered with its snapshot and non-secret draft.
 */
export function LoadingScreen() {
    const [slow, setSlow] = useState(false)
    useEffect(() => {
        const handle = setTimeout(() => {
            setSlow(true)
        }, 8_000)
        return () => {
            clearTimeout(handle)
        }
    }, [])
    return (
        <PageFrame>
            <PageHeader title="Checking this server" />
            <div className="flex items-center gap-3">
                <Spinner label="Checking this server" />
                <p className="text-muted-foreground">
                    Asking the setup session what state this node is in.
                </p>
            </div>
            {slow ? (
                <InlineAlert
                    tone="warn"
                    title="This is taking longer than expected"
                >
                    Make sure the setup session is still running, and that the
                    browser can reach the transport named in
                    <code className="font-mono"> setup-runtime.json</code>.
                </InlineAlert>
            ) : null}
        </PageFrame>
    )
}

/** The transport did not answer: the one state the rest of the page cannot work around. */
export function ConnectionProblem({
    message,
    retrying,
    onRetry,
}: {
    message: string
    retrying: boolean
    onRetry: () => void
}) {
    const { channel, runtime } = useSetupSessionContext()
    return (
        <PageFrame>
            <PageHeader
                title="Setup cannot reach the session"
                description="Nothing on this server has been changed. The page keeps asking, and it carries on by itself once the session answers."
            />
            <ReadError what="the setup session" onRetry={onRetry} />
            <InlineAlert tone="danger" title="What the session said">
                {message}
            </InlineAlert>
            <Panel title="What to check" padded>
                <ul className="list-disc space-y-1 pl-5">
                    <li>The setup session is still running on the node.</li>
                    <li>
                        The transport in{' '}
                        <code className="font-mono">setup-runtime.json</code> is
                        reachable from this browser: {channel.transportLabel}.
                    </li>
                    <li>
                        {runtime.mode === 'hosted'
                            ? 'The hosted relay has this session and the browser holds its pairing fragment or short code.'
                            : 'The CLI bridge is listening on the configured loopback address.'}
                    </li>
                </ul>
                <div className="mt-4">
                    <Button
                        variant="primary"
                        loading={retrying}
                        onClick={onRetry}
                    >
                        Try again
                    </Button>
                </div>
            </Panel>
        </PageFrame>
    )
}

/**
 * The no-fragment fallback: a browser that has the short code printed by the
 * CLI but no `#s/#pair` fragment and no resume record pairs directly. The
 * session id usually survives in the link path (`/s/<id>`); otherwise the
 * operator can supply it too. Nothing here is stored.
 */
export function PairingCodeScreen({
    defaultSessionId,
    onPair,
}: {
    defaultSessionId: string | null
    onPair: (input: {
        readonly sessionId: string
        readonly code: string
    }) => Promise<void>
}) {
    const [sessionId, setSessionId] = useState(defaultSessionId ?? '')
    const [code, setCode] = useState('')
    const [submitting, setSubmitting] = useState(false)
    const [error, setError] = useState<string | null>(null)

    const submit = async (event: SyntheticEvent<HTMLFormElement>) => {
        event.preventDefault()
        const trimmedSessionId = sessionId.trim()
        const normalizedCode = normalizePairingCode(code)
        if (trimmedSessionId.length === 0) {
            setError('Enter the session ID from the setup link.')
            return
        }
        if (normalizedCode.length === 0) {
            setError('Enter the pairing code printed by `deployer start`.')
            return
        }
        setSubmitting(true)
        setError(null)
        try {
            await onPair({
                sessionId: trimmedSessionId,
                code: normalizedCode,
            })
        } catch (cause: unknown) {
            setError(
                getErrorMessage(
                    cause,
                    'The installer did not accept this pairing code.'
                )
            )
        } finally {
            setSubmitting(false)
        }
    }

    return (
        <PageFrame>
            <PageHeader
                title="Pair this browser"
                description="This page has no setup link secret. Enter the short pairing code printed by `deployer start` to continue on the same encrypted session."
            />
            <Panel title="Pairing code" padded>
                <form
                    className="space-y-4"
                    onSubmit={(event) => {
                        void submit(event)
                    }}
                >
                    <Field
                        label="Session ID"
                        hint="The part of the printed link after /s/. It is usually already in this address."
                        required
                    >
                        <TextInput
                            autoComplete="off"
                            autoCapitalize="off"
                            spellCheck={false}
                            mono
                            value={sessionId}
                            onChange={(event) => {
                                setSessionId(event.target.value)
                            }}
                        />
                    </Field>
                    <Field
                        label="Pairing code"
                        hint="The 12-character code from the CLI terminal. Dashes and case do not matter."
                        required
                    >
                        <TextInput
                            autoComplete="off"
                            autoCapitalize="characters"
                            spellCheck={false}
                            mono
                            placeholder="ABCD-EFGH-JKMN"
                            value={code}
                            onChange={(event) => {
                                setCode(event.target.value)
                            }}
                        />
                    </Field>
                    {error === null ? null : (
                        <InlineAlert
                            tone="danger"
                            title="Pairing did not complete"
                        >
                            {error}
                        </InlineAlert>
                    )}
                    <div className="flex flex-wrap items-center gap-3">
                        <Button
                            type="submit"
                            variant="primary"
                            loading={submitting}
                        >
                            Pair this browser
                        </Button>
                        <span className="text-muted-foreground">
                            The code is single-use and expires with the
                            installer session.
                        </span>
                    </div>
                </form>
            </Panel>
        </PageFrame>
    )
}

export interface RunIdentity {
    readonly email: string
    readonly password: string
}

/**
 * The way out after success, and the "already configured" screen.
 *
 * Local mode keeps the same-origin `/api/auth` proxy, so it can sign the admin
 * in with the password still in memory. Hosted mode cannot: the button opens
 * the platform and the operator signs in there.
 */
export function FinalScreen({
    snapshot,
    runtime,
    identity,
}: {
    snapshot: SetupSnapshot
    runtime: SetupRuntimeConfig
    identity: RunIdentity | null
}) {
    const { channel } = useSetupSessionContext()
    // Keyed by run: a new run falls back to its own snapshot immediately, so
    // the effect never has to reset this state synchronously.
    const [destinationResult, setDestinationResult] = useState<{
        readonly runId: string
        readonly destination?: SetupDestinationView
    } | null>(null)
    const [signingIn, setSigningIn] = useState(false)
    const [error, setError] = useState<string | null>(null)

    const destinationForRun =
        destinationResult?.runId === snapshot.runId ? destinationResult : null
    const destination =
        snapshot.destination.url !== null
            ? snapshot.destination
            : (destinationForRun?.destination ?? snapshot.destination)
    const loadingDestination =
        snapshot.destination.url === null && destinationForRun === null

    useEffect(() => {
        if (snapshot.destination.url !== null) return
        let cancelled = false
        void channel.destination().then(
            (next) => {
                if (!cancelled) {
                    setDestinationResult({
                        runId: snapshot.runId,
                        destination: next,
                    })
                }
            },
            () => {
                if (!cancelled) {
                    setDestinationResult({ runId: snapshot.runId })
                }
            }
        )
        return () => {
            cancelled = true
        }
    }, [channel, snapshot.destination.url, snapshot.runId])

    const url = destination.url ?? resolvePostSetupRedirect()
    const isDashboard = destination.kind === 'dashboard'
    const authProxy = runtime.authProxy
    const canSignIn =
        runtime.mode === 'local' && authProxy !== null && identity !== null

    const go = async () => {
        markSetupComplete()
        if (!canSignIn) {
            window.location.assign(url)
            return
        }
        setSigningIn(true)
        setError(null)
        try {
            await signInWithEmail(authProxy, identity)
            window.location.assign(url)
        } catch (cause: unknown) {
            setError(getErrorMessage(cause, 'Sign in failed'))
            setSigningIn(false)
        }
    }

    const label = canSignIn
        ? isDashboard
            ? 'Sign in and open the dashboard'
            : 'Sign in and continue'
        : isDashboard
          ? 'Open the dashboard'
          : destination.kind === 'api-console'
            ? 'Open the API console'
            : 'Continue'

    return (
        <PageFrame>
            <PageHeader
                title={
                    snapshot.status === 'succeeded'
                        ? 'Setup is complete'
                        : 'This node is already configured'
                }
                meta={<StatusMark tone="live" word="Configured" />}
                description={
                    snapshot.status === 'succeeded'
                        ? 'The platform is installed, converged, and ready to sign in to.'
                        : 'A platform already exists on this node. Setup runs once per node, so the wizard is not offered again.'
                }
            />

            <Panel title="The platform is ready" padded>
                <div className="space-y-4">
                    <p>
                        {runtime.mode === 'hosted'
                            ? 'This page cannot sign you in to the platform on another origin. Open it and sign in with the admin account.'
                            : identity !== null
                              ? 'The local setup host can sign the admin in with the same-origin auth proxy, so the session carries to the dashboard.'
                              : 'Open the platform and sign in with an account that already has access.'}
                    </p>
                    {identity !== null ? (
                        <p className="text-muted-foreground">
                            Admin email:{' '}
                            <span className="font-medium">
                                {identity.email}
                            </span>
                        </p>
                    ) : null}
                    <div className="flex flex-wrap items-center gap-3">
                        <Button
                            variant="primary"
                            size="lg"
                            loading={signingIn || loadingDestination}
                            disabled={destination.kind === 'none'}
                            onClick={() => {
                                void go()
                            }}
                        >
                            {signingIn ? 'Signing in' : label}
                        </Button>
                        {destination.url === null ? (
                            <span className="text-muted-foreground">
                                The engine did not publish a destination yet.
                            </span>
                        ) : (
                            <a
                                className="text-muted-foreground underline underline-offset-4"
                                href={url}
                            >
                                {url}
                            </a>
                        )}
                    </div>
                    {error === null ? null : (
                        <InlineAlert tone="danger" title="Could not sign in">
                            {error}. Your account exists; sign in from the
                            platform instead.
                        </InlineAlert>
                    )}
                </div>
            </Panel>
            <p className="text-muted-foreground">
                To change settings or add nodes, use the platform console.
            </p>
        </PageFrame>
    )
}
