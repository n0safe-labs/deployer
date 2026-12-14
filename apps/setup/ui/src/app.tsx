import { useCallback, useEffect, useMemo, useState } from 'react'

import {
    Button,
    InlineAlert,
    PageFrame,
    PageHeader,
    Spinner,
} from '@deployer/ui/dashboard'

import {
    PreflightBlocked,
    ServerFacts,
} from '@/components/setup/screens/preflight'
import { RunningScreen } from '@/components/setup/screens/running-screen'
import {
    ConnectionProblem,
    FinalScreen,
    LoadingScreen,
    PairingCodeScreen,
    type RunIdentity,
} from '@/components/setup/screens/status-screens'
import { Wizard } from '@/components/setup/wizard/wizard'
import { SetupShell } from '@/components/shell/setup-shell'
import {
    clearSetupDraft,
    draftFromConfiguration,
    draftFromSaved,
    readSetupDraft,
    saveSetupDraft,
    type SetupDraft,
} from '@/lib/draft'
import { getErrorMessage } from '@/lib/errors'
import {
    draftToPatch,
    emptyDraft,
    secretsForDraft,
    type Draft,
} from '@/lib/machine'
import { loadRuntimeConfig, type LoadedRuntimeConfig } from '@/runtime-config'
import {
    SetupSessionProvider,
    useSetupSessionContext,
    type SetupSessionContextValue,
} from '@/session/session-context'
import { useSetupSession } from '@/session/use-setup-session'
import { createSetupChannel } from '@/transport'
import { readSetupSessionId } from '@/transport/pairing'
import type { SetupPreflightReport } from '@/transport/session-channel'

function newCommandId(): string {
    return crypto.randomUUID()
}

/**
 * Top-level boot: every host serves the same bytes, and `setup-runtime.json`
 * selects the transport. Nothing mode-specific is compiled into this module.
 */
export function App() {
    const [runtime, setRuntime] = useState<LoadedRuntimeConfig | null>(null)
    const [runtimeError, setRuntimeError] = useState<string | null>(null)

    useEffect(() => {
        let cancelled = false
        void loadRuntimeConfig().then(
            (loaded) => {
                if (!cancelled) setRuntime(loaded)
            },
            (error: unknown) => {
                if (!cancelled) {
                    setRuntimeError(
                        getErrorMessage(
                            error,
                            'The setup host configuration could not be read.'
                        )
                    )
                }
            }
        )
        return () => {
            cancelled = true
        }
    }, [])

    if (runtimeError !== null) {
        return (
            <PageFrame>
                <PageHeader title="This setup page is not configured" />
                <InlineAlert
                    tone="danger"
                    title="The host document is missing or invalid"
                >
                    {runtimeError}
                </InlineAlert>
            </PageFrame>
        )
    }

    if (runtime === null) {
        return (
            <div className="flex min-h-dvh items-center justify-center gap-3">
                <Spinner label="Starting setup" />
                <p className="text-muted-foreground">
                    Reading the setup host configuration.
                </p>
            </div>
        )
    }

    return <RuntimeApp loaded={runtime} />
}

function RuntimeApp({ loaded }: { loaded: LoadedRuntimeConfig }) {
    const config = loaded.config
    const channel = useMemo(() => createSetupChannel({ config }), [config])
    const session = useSetupSession(channel)
    const value = useMemo<SetupSessionContextValue>(
        () => ({ channel, runtime: config, ...session }),
        [channel, config, session]
    )

    return (
        <SetupSessionProvider value={value}>
            <SetupShell>
                <SetupApplication loaded={loaded} />
            </SetupShell>
        </SetupSessionProvider>
    )
}

type Screen = 'loading' | 'error' | 'pairing' | 'final' | 'progress' | 'wizard'

const PAIRING_CODE_ERRORS = new Set([
    'SETUP_SESSION_MISSING',
    'SETUP_CLAIM_MISSING',
    'SETUP_NOT_PAIRED',
])

function deriveScreen(input: {
    snapshot: SetupSessionContextValue['snapshot']
    loading: boolean
    loadError: string | null
    loadErrorCode: string | null
    pairingCodeAvailable: boolean
    forceWizard: boolean
}): Screen {
    if (input.snapshot === null) {
        if (
            input.pairingCodeAvailable &&
            input.loadErrorCode !== null &&
            PAIRING_CODE_ERRORS.has(input.loadErrorCode)
        ) {
            return 'pairing'
        }
        return input.loadError === null ? 'loading' : 'error'
    }
    const snapshot = input.snapshot
    const configured =
        snapshot.node.configuredAt !== null ||
        snapshot.node.setupState === 'setup_done'
    if (snapshot.status === 'succeeded') return 'final'
    if (
        configured &&
        snapshot.status !== 'applying' &&
        snapshot.status !== 'failed'
    ) {
        return 'final'
    }
    if (snapshot.status === 'applying') return 'progress'
    if (snapshot.status === 'failed' && !input.forceWizard) return 'progress'
    return 'wizard'
}

function SetupApplication({ loaded }: { loaded: LoadedRuntimeConfig }) {
    const session = useSetupSessionContext()
    const {
        snapshot,
        loading,
        loadError,
        loadErrorCode,
        events,
        connection,
        refresh,
    } = session

    const [saved, setSaved] = useState<SetupDraft | null>(() =>
        readSetupDraft()
    )
    const [identity, setIdentity] = useState<RunIdentity | null>(null)
    const [wizardKey, setWizardKey] = useState(0)
    const [forceWizard, setForceWizard] = useState(false)
    const [notice, setNotice] = useState<string | null>(null)
    const [submitting, setSubmitting] = useState(false)
    const [retrying, setRetrying] = useState(false)
    const [cancelling, setCancelling] = useState(false)
    const [preflight, setPreflight] = useState<SetupPreflightReport | null>(
        null
    )
    const [preflightLoading, setPreflightLoading] = useState(false)
    const [preflightError, setPreflightError] = useState<string | null>(null)

    const pairingCodeAvailable =
        loaded.config.mode === 'hosted' &&
        session.channel.pairWithCode !== undefined
    const screen = deriveScreen({
        snapshot,
        loading,
        loadError,
        loadErrorCode,
        pairingCodeAvailable,
        forceWizard,
    })

    const initialDraft = useMemo<Draft>(() => {
        if (saved !== null) return draftFromSaved(saved)
        if (session.engineDraft !== null) {
            const fromEngine = draftFromConfiguration(
                session.engineDraft.configuration
            )
            if (fromEngine !== null) return fromEngine
        }
        return emptyDraft()
    }, [saved, session.engineDraft])

    const initialStep =
        initialDraft.mode === null
            ? 'start'
            : saved !== null
              ? 'review'
              : 'start'

    const recheckPreflight = useCallback(async () => {
        setPreflightLoading(true)
        setPreflightError(null)
        try {
            setPreflight(await session.channel.preflight())
        } catch (error: unknown) {
            setPreflightError(
                getErrorMessage(error, 'The host checks did not answer.')
            )
        } finally {
            setPreflightLoading(false)
        }
    }, [session.channel])

    const pairWithCode = useCallback(
        async (input: { sessionId: string; code: string }) => {
            const channel = session.channel
            if (channel.pairWithCode === undefined) {
                throw new Error(
                    'This setup transport does not support pairing codes.'
                )
            }
            await channel.pairWithCode(input)
            await refresh()
        },
        [session.channel, refresh]
    )

    // The preflight is read-only and only needed before the wizard. A refresh
    // invalidates it; the button re-runs exactly the same call.
    useEffect(() => {
        if (screen !== 'wizard') return
        if (preflight !== null || preflightLoading || preflightError !== null) {
            return
        }
        let cancelled = false
        void session.channel.preflight().then(
            (report) => {
                if (!cancelled) setPreflight(report)
            },
            (error: unknown) => {
                if (!cancelled) {
                    setPreflightError(
                        getErrorMessage(
                            error,
                            'The host checks did not answer.'
                        )
                    )
                }
            }
        )
        return () => {
            cancelled = true
        }
    }, [screen, preflight, preflightLoading, preflightError, session.channel])

    useEffect(() => {
        if (screen === 'progress' || screen === 'final') {
            // The run moved on, so the "show the wizard" override no longer
            // applies to a later failure of this attempt.
            // eslint-disable-next-line react-hooks/set-state-in-effect -- reset an override on a screen transition
            setForceWizard(false)
        }
    }, [screen])

    const submit = useCallback(
        async (draft: Draft) => {
            if (snapshot === null) return
            setSubmitting(true)
            setNotice(null)
            // Save the redacted draft FIRST: a refused submit still reloads into
            // the operator's answers, never into their password. It is stored,
            // not lifted into React state: doing that would remount the wizard
            // and drop the password that is still in this tab.
            saveSetupDraft(draft)

            try {
                const updated = await session.channel.update({
                    revision: snapshot.revision + 1,
                    commandId: newCommandId(),
                    patch: draftToPatch(draft, window.location.origin),
                    secrets: secretsForDraft(draft),
                })
                session.replaceSnapshot(updated)

                const validation = await session.channel.validate({
                    revision: updated.revision,
                })
                if (!validation.valid) {
                    const issues = validation.issues
                        .map((issue) => issue.message)
                        .filter((message) => message.length > 0)
                    setNotice(
                        issues.length > 0
                            ? `The server refused the draft: ${issues.join(' ')}`
                            : 'The server refused the draft. Check the answers and try again.'
                    )
                    return
                }

                const applied = await session.channel.apply({
                    revision: updated.revision,
                    operationId: newCommandId(),
                })
                session.replaceSnapshot(applied)
                session.restartStream()
                setForceWizard(false)
                // Only an accepted apply creates the account; keeping the
                // password for a failed attempt would offer a sign-in the node
                // never created.
                setIdentity(
                    draft.mode === 'local'
                        ? {
                              email: draft.account.email.trim(),
                              password: draft.account.password,
                          }
                        : null
                )
            } catch (error: unknown) {
                setNotice(
                    getErrorMessage(
                        error,
                        'Setup could not start. The previous answers are kept.'
                    )
                )
                void refresh()
            } finally {
                setSubmitting(false)
            }
        },
        [snapshot, session, refresh]
    )

    const retry = useCallback(async () => {
        if (snapshot === null) return
        setRetrying(true)
        setNotice(null)
        try {
            const next = await session.channel.retry({
                operationId: snapshot.operationId ?? newCommandId(),
            })
            session.replaceSnapshot(next)
            session.restartStream()
            setForceWizard(false)
        } catch (error: unknown) {
            setNotice(
                getErrorMessage(error, 'The failed phase could not be retried.')
            )
            void refresh()
        } finally {
            setRetrying(false)
        }
    }, [snapshot, session, refresh])

    const cancel = useCallback(async () => {
        if (snapshot === null) return
        setCancelling(true)
        setNotice(null)
        try {
            const next = await session.channel.cancel({
                ...(snapshot.operationId === null
                    ? {}
                    : { operationId: snapshot.operationId }),
            })
            session.replaceSnapshot(next)
            setForceWizard(true)
            setWizardKey((key) => key + 1)
        } catch (error: unknown) {
            setNotice(getErrorMessage(error, 'The run could not be cancelled.'))
        } finally {
            setCancelling(false)
        }
    }, [snapshot, session])

    const changeAnswers = useCallback(async () => {
        // A failed pre-gate run is cancelled before a new draft is submitted;
        // if the gate already opened, discard the local timeline only and let
        // the engine decide whether a new revision is accepted.
        if (
            snapshot !== null &&
            snapshot.status === 'failed' &&
            !snapshot.gate.open
        ) {
            setCancelling(true)
            try {
                const next = await session.channel.cancel({
                    ...(snapshot.operationId === null
                        ? {}
                        : { operationId: snapshot.operationId }),
                })
                session.replaceSnapshot(next)
            } catch {
                // The server may have moved on; showing the wizard is still
                // better than trapping the operator on a terminal screen.
            } finally {
                setCancelling(false)
            }
        }
        setForceWizard(true)
        setWizardKey((key) => key + 1)
        setNotice(null)
    }, [snapshot, session])

    const discardSaved = useCallback(() => {
        clearSetupDraft()
        setSaved(null)
        setWizardKey((key) => key + 1)
    }, [])

    if (screen === 'loading') return <LoadingScreen />
    if (screen === 'pairing') {
        return (
            <PairingCodeScreen
                defaultSessionId={readSetupSessionId()}
                onPair={pairWithCode}
            />
        )
    }
    if (screen === 'error') {
        return (
            <ConnectionProblem
                message={loadError ?? 'The setup session did not answer.'}
                retrying={loading}
                onRetry={() => {
                    void refresh()
                }}
            />
        )
    }
    if (snapshot === null) return <LoadingScreen />

    if (screen === 'final') {
        return (
            <>
                <FinalScreen
                    snapshot={snapshot}
                    runtime={loaded.config}
                    identity={identity}
                />
            </>
        )
    }

    if (screen === 'progress') {
        return (
            <>
                {notice === null ? null : (
                    <InlineAlert tone="danger" title="Setup could not continue">
                        {notice}
                    </InlineAlert>
                )}
                <RunningScreen
                    snapshot={snapshot}
                    events={events}
                    connection={connection}
                    onRetry={() => {
                        void retry()
                    }}
                    onChangeAnswers={
                        !snapshot.gate.open
                            ? () => {
                                  void changeAnswers()
                              }
                            : null
                    }
                    onCancel={
                        snapshot.status === 'applying' && !snapshot.gate.open
                            ? () => {
                                  void cancel()
                              }
                            : null
                    }
                    onReconnect={session.reconnect}
                    retrying={retrying}
                    cancelling={cancelling}
                />
            </>
        )
    }

    /* ── wizard ──────────────────────────────────────────────────────────── */
    if (preflight === null) {
        if (preflightError !== null) {
            return (
                <PageFrame>
                    <PageHeader title="Could not check this server" />
                    <InlineAlert
                        tone="danger"
                        title="Setup stays closed until the checks answer"
                        action={
                            <Button
                                variant="primary"
                                loading={preflightLoading}
                                onClick={() => {
                                    void recheckPreflight()
                                }}
                            >
                                Try again
                            </Button>
                        }
                    >
                        {preflightError}
                    </InlineAlert>
                </PageFrame>
            )
        }
        return <LoadingScreen />
    }

    if (!preflight.ready) {
        return (
            <PreflightBlocked
                report={preflight}
                onRecheck={() => {
                    void recheckPreflight()
                }}
                rechecking={preflightLoading}
            />
        )
    }

    const previousFailure =
        snapshot.status === 'failed' && snapshot.error != null
            ? snapshot.error.message
            : null

    return (
        <PageFrame>
            <PageHeader
                className="lg:sr-only"
                title="Set up Deployer"
                description="Install the platform on this server, or add this server to a cluster you already run. Nothing changes until you start the installation on the last step."
            />
            <Wizard
                key={`${String(wizardKey)}-${saved?.savedAt ?? 'fresh'}`}
                initialDraft={initialDraft}
                initialStep={initialStep}
                submitting={submitting}
                hosted={loaded.config.mode === 'hosted'}
                facts={
                    <ServerFacts
                        report={preflight}
                        onRecheck={() => {
                            void recheckPreflight()
                        }}
                        rechecking={preflightLoading}
                    />
                }
                notice={
                    notice !== null ? (
                        <InlineAlert tone="danger" title="Setup did not start">
                            {notice}
                        </InlineAlert>
                    ) : previousFailure !== null ? (
                        <InlineAlert
                            tone="warn"
                            title="The previous attempt failed"
                        >
                            {previousFailure}
                        </InlineAlert>
                    ) : null
                }
                onSubmit={(draft) => {
                    void submit(draft)
                }}
            />
            <div className="mt-6 space-y-3">
                <InlineAlert tone="info" title="Where the secrets go">
                    {loaded.config.mode === 'hosted'
                        ? 'Passwords and the join token are sealed to the installer session; the relay only routes ciphertext.'
                        : 'Passwords and the join token are never stored in this tab. The CLI may ask for them on the terminal before the installation starts.'}
                </InlineAlert>
                {saved !== null ? (
                    <p className="text-muted-foreground flex flex-wrap items-center justify-between gap-2">
                        <span>
                            Restored your earlier answers from this tab.
                            Passwords and tokens are never saved, so they are
                            asked again.
                        </span>
                        <Button
                            size="sm"
                            variant="quiet"
                            onClick={discardSaved}
                        >
                            Discard them
                        </Button>
                    </p>
                ) : null}
            </div>
        </PageFrame>
    )
}
