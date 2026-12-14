'use client'

import { useQueryClient } from '@tanstack/react-query'
import { useCallback, useEffect, useMemo, useState } from 'react'

import type { SetupInitializeInput } from '@deployer/contracts-entities'
import {
    Button,
    InlineAlert,
    PageFrame,
    PageHeader,
} from '@deployer/ui/dashboard'

import { adoptSetupClaim } from '@/lib/setup/claim/claim'
import { readStartedHere, writeStartedHere } from '@/lib/setup/core/complete'
import {
    clearSetupDraft,
    readSetupDraft,
    type SetupDraft,
} from '@/lib/setup/draft/draft'
import { getErrorMessage } from '@/lib/setup/core/errors'
import {
    setupKeys,
    useSetupPhase,
    useSetupPreflight,
    useSetupState,
    useTriggerInitialize,
} from '@/lib/setup/core/hooks'
import { draftFromSaved, type Draft } from '@/lib/setup/machine/machine'
import {
    classifyTriggerFailure,
    deriveSurface,
    isStaleStartedHere,
    previousFailure,
} from '@/lib/setup/surface/surface'
import { useSetupStream } from '@/lib/setup/stream/use-setup-stream'

import { PreflightBlocked, ServerFacts } from '../screens/preflight'
import { RunningScreen, type RunIdentity } from '../screens/running-screen'
import {
    ConnectionProblem,
    DoneScreen,
    LoadingScreen,
} from '../screens/status-screens'
import { Wizard } from './wizard'

/**
 * The setup page: it decides what to show from the server, then shows it.
 *
 *   loading  until the server answers (or says it cannot)
 *   done     the node already has a platform (setup runs once, so no wizard)
 *   running  an install is going: this tab's own, or another session's (watch only)
 *   wizard   a fresh node: the host checks, then the form
 *
 * The rules live in `deriveSurface`. Everything here is wiring: adopt the claim, poll the server,
 * start a run, and turn a refused trigger into the right surface.
 */
export function SetupApp() {
    const queryClient = useQueryClient()

    // ── Read once after mount: `sessionStorage` is invisible to the server, and using it during
    // hydration would mismatch the server's markup. Queries wait for this, so the first request
    // already carries a claim that arrived in the address bar.
    const [booted, setBooted] = useState(false)
    const [claimHeld, setClaimHeld] = useState(false)
    const [saved, setSaved] = useState<SetupDraft | null>(null)
    const [triggeredHere, setTriggeredHere] = useState(false)
    const [startedThisPage, setStartedThisPage] = useState(false)
    useEffect(() => {
        // Browser-only boot: sessionStorage and the claim link are invisible to the server, so
        // reading them on the first render would mismatch hydration. This runs once, after mount.
        // eslint-disable-next-line react-hooks/set-state-in-effect -- one-time hydration boot
        setClaimHeld(adoptSetupClaim(window.location.search) !== null)
        setSaved(readSetupDraft())
        if (readStartedHere()) setTriggeredHere(true)
        setBooted(true)
    }, [])

    const state = useSetupState({ enabled: booted })
    const phaseQuery = useSetupPhase({ enabled: booted })
    const trigger = useTriggerInitialize()

    const [retained, setRetained] = useState<SetupInitializeInput | null>(null)
    const [lastDraft, setLastDraft] = useState<Draft | null>(null)
    const [notice, setNotice] = useState<string | null>(null)
    // A new key rebuilds the wizard, for "discard answers" and "change answers".
    const [wizardKey, setWizardKey] = useState(0)
    // Bumped when THIS tab starts or restarts a run: a new run is a new timeline.
    const [session, setSession] = useState(0)

    const phase = phaseQuery.data ?? undefined
    const configured =
        state.data === undefined
            ? undefined
            : state.data.state === 'completed' || !state.data.needsSetup
    const surface = deriveSurface({
        configured,
        phase: phase?.phase,
        phaseSettled: booted && !phaseQuery.isPending,
        triggeredHere,
    })

    // The flag restored from this tab is dropped when the server has been reset under it (see
    // `isStaleStartedHere`); a run THIS page lifetime started is never dropped.
    const staleFlag = isStaleStartedHere({
        triggeredHere,
        startedThisPage,
        configured,
        phase: phase?.phase,
        phaseSettled: booted && !phaseQuery.isPending,
    })
    useEffect(() => {
        if (!staleFlag) return
        writeStartedHere(false)
        // The stored flag has just been cleared; drop the same flag from this render.
        // eslint-disable-next-line react-hooks/set-state-in-effect -- clear a restored session flag
        setTriggeredHere(false)
    }, [staleFlag])

    const preflight = useSetupPreflight({
        enabled: booted && surface === 'wizard',
    })
    const stream = useSetupStream({ enabled: surface === 'running', session })

    const refresh = useCallback(() => {
        void queryClient.invalidateQueries({ queryKey: setupKeys.all })
    }, [queryClient])

    // A refused trigger decides what the page becomes, from the SERVER's answer, not from this
    // tab's guess. Handling it in the mutation callback, not in an effect on `trigger.error`, keeps
    // the page state event-driven and avoids rendering the error once before the effect runs.
    const handleTriggerError = useCallback(
        (error: unknown) => {
            const kind = classifyTriggerFailure(error)
            writeStartedHere(false)
            setTriggeredHere(false)
            if (kind === 'claim') {
                setNotice(
                    'This browser is not holding the installer’s claim. Open the claim link the installer printed (it works once; restart the setup service for a new one), then try again.'
                )
            } else if (kind === 'other') {
                setNotice(getErrorMessage(error, 'Setup could not start.'))
            }
            // `complete` and `running` need no message: the refreshed state shows the done screen
            // or the run that is already going.
            refresh()
            trigger.reset()
        },
        [refresh, trigger]
    )

    const start = useCallback(
        (input: SetupInitializeInput, draft: Draft) => {
            setNotice(null)
            setRetained(input)
            setLastDraft(draft)
            writeStartedHere(true)
            setStartedThisPage(true)
            setTriggeredHere(true)
            setSession((value) => value + 1)
            trigger.mutate(input, { onError: handleTriggerError })
        },
        [handleTriggerError, trigger]
    )

    const changeAnswers = useCallback(() => {
        writeStartedHere(false)
        setTriggeredHere(false)
        setWizardKey((key) => key + 1)
        trigger.reset()
        refresh()
    }, [trigger, refresh])

    const identity = useMemo<RunIdentity | null>(
        () =>
            retained?.strategy === 'local'
                ? { email: retained.email, password: retained.password }
                : null,
        [retained]
    )

    /* ── done ────────────────────────────────────────────────────────────── */
    if (surface === 'done') return <DoneScreen />

    /* ── loading, or the orchestrator cannot be reached ──────────────────── */
    if (surface === 'loading') {
        if (state.isError && state.data === undefined) {
            return (
                <ConnectionProblem
                    message={getErrorMessage(
                        state.error,
                        'The setup service did not answer.'
                    )}
                    retrying={state.isFetching}
                    onRetry={() => {
                        void state.refetch()
                    }}
                />
            )
        }
        return <LoadingScreen />
    }

    /* ── running ─────────────────────────────────────────────────────────── */
    if (surface === 'running') {
        const strategy =
            retained?.strategy ??
            (state.data?.bootstrapStrategy === 'remote' ? 'remote' : 'local')
        return (
            <RunningScreen
                events={stream.events}
                reconnectAttempt={stream.reconnectAttempt}
                streamError={stream.error}
                onReconnect={stream.retry}
                mine={triggeredHere}
                strategy={strategy}
                identity={identity}
                phase={phase}
                // Retry and change-answers only for a run this tab owns: from a watching tab either
                // would fight the install already going.
                onRetry={
                    triggeredHere && retained
                        ? () => {
                              setStartedThisPage(true)
                              setSession((value) => value + 1)
                              trigger.mutate(retained, {
                                  onError: handleTriggerError,
                              })
                          }
                        : null
                }
                onStartOver={triggeredHere ? changeAnswers : null}
            />
        )
    }

    /* ── wizard ──────────────────────────────────────────────────────────── */
    const report = preflight.data
    if (report === undefined) {
        if (preflight.isError) {
            return (
                <PageFrame>
                    <PageHeader title="Could not check this server" />
                    <InlineAlert
                        tone="danger"
                        title="Setup stays closed until the checks answer"
                        action={
                            <Button
                                variant="primary"
                                loading={preflight.isFetching}
                                onClick={() => {
                                    void preflight.refetch()
                                }}
                            >
                                Try again
                            </Button>
                        }
                    >
                        {getErrorMessage(
                            preflight.error,
                            'The host checks did not answer.'
                        )}
                        {claimHeld
                            ? ''
                            : ' If this says a claim is required, open the claim link the installer printed in this browser.'}
                    </InlineAlert>
                </PageFrame>
            )
        }
        return <LoadingScreen />
    }

    const recheck = () => {
        void preflight.refetch()
    }
    if (!report.ready) {
        return (
            <PreflightBlocked
                report={report}
                onRecheck={recheck}
                rechecking={preflight.isFetching}
            />
        )
    }

    const failure = previousFailure(phase, triggeredHere)
    const initialDraft = lastDraft ?? draftFromSaved(saved)
    const noticeText =
        notice ??
        (failure === null
            ? null
            : `The previous setup attempt failed: ${failure}`)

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
                initialStep={lastDraft ? 'review' : 'start'}
                serverUrl={
                    typeof window === 'undefined' ? '' : window.location.origin
                }
                facts={
                    <ServerFacts
                        report={report}
                        onRecheck={recheck}
                        rechecking={preflight.isFetching}
                    />
                }
                onStart={start}
                notice={
                    noticeText === null ? null : (
                        <InlineAlert tone="danger" title="Setup did not start">
                            {noticeText}
                        </InlineAlert>
                    )
                }
            />
            {saved && !lastDraft ? (
                <p className="text-muted-foreground flex flex-wrap items-center justify-between gap-2">
                    <span>
                        Restored your earlier answers from this tab. Passwords
                        and tokens are never saved, so they are asked again.
                    </span>
                    <Button
                        size="sm"
                        variant="quiet"
                        onClick={() => {
                            clearSetupDraft()
                            setSaved(null)
                        }}
                    >
                        Discard them
                    </Button>
                </p>
            ) : null}
        </PageFrame>
    )
}
