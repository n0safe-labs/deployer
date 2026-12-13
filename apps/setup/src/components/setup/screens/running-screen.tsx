'use client'

import { RefreshCw } from 'lucide-react'
import { useCallback, useMemo, useState } from 'react'

import type { SetupStreamEvent } from '@deployer/contracts-entities'
import {
    Button,
    CodeBlock,
    Disclosure,
    InlineAlert,
    LogViewer,
    PageFrame,
    PageHeader,
    Panel,
    ProgressBar,
    Spinner,
    StatusMark,
    detectLevel,
    type LogLine,
} from '@deployer/ui/dashboard'

import { signInWithEmail } from '@/lib/setup/core/auth'
import { markSetupComplete } from '@/lib/setup/core/complete'
import { getErrorMessage } from '@/lib/setup/core/errors'
import { retryHandover, usePostSetupDestination } from '@/lib/setup/core/hooks'
import { resolvePostSetupRedirect } from '@/lib/setup/core/redirect-target'
import { isInFlight, type PhaseSnapshot } from '@/lib/setup/surface/surface'
import {
    buildTasksFromEvents,
    isPipelineComplete,
    taskCounts,
} from '@/lib/setup/tasks/tasks'
import {
    usePlatformVerification,
    VERIFICATION_DEADLINE_MS,
} from '@/lib/setup/verification/use-platform-verification'

import { TaskList } from './progress'

/** What this tab knows about the admin it created, to sign them in at the end. */
export interface RunIdentity {
    email: string
    password: string
}

interface Props {
    events: readonly SetupStreamEvent[]
    /** A drop is being retried: the attempt number, 0 when connected. */
    reconnectAttempt: number
    /** The stream gave up (or the server refused it). */
    streamError: string | null
    onReconnect: () => void
    /** This tab started the run, rather than joining one that was already going. */
    mine: boolean
    strategy: 'local' | 'remote'
    /** Present only in the tab that typed the password, and only until it is reloaded. */
    identity: RunIdentity | null
    phase: PhaseSnapshot | undefined
    /** Retry the install with the same answers. Only for a run this tab owns. */
    onRetry: (() => void) | null
    /** Go back and change the answers. Only for a run this tab owns, and only when nothing is running. */
    onStartOver: (() => void) | null
}

/**
 * A run in progress: the live steps, the log, and what to do if it stops.
 *
 * When another session started it, this tab is a read-only window onto the same run: it says so
 * and offers neither Retry nor Change answers, since either would fight the install already going.
 */
export function RunningScreen({
    events,
    reconnectAttempt,
    streamError,
    onReconnect,
    mine,
    strategy,
    identity,
    phase,
    onRetry,
    onStartOver,
}: Props) {
    const tasks = useMemo(() => buildTasksFromEvents(events), [events])

    // SEARCHED, NOT READ FROM THE LAST EVENT: two producers append to this one timeline and the
    // later one can append AFTER the terminal event (the ingress swap reports on top of the API's
    // `completed`). Searching the whole timeline keeps a terminal state sticky.
    const completed = events.some((event) => event.type === 'completed')
    const errorEvent = events.find(
        (event): event is Extract<SetupStreamEvent, { type: 'error' }> =>
            event.type === 'error'
    )
    // The pipeline is over only when every announced step has finished: `completed` alone arrives
    // BEFORE the ingress swap.
    const serverDone = completed && isPipelineComplete(tasks)
    const failure =
        errorEvent?.message ??
        (phase?.phase === 'failed' ? phase.detail || 'Setup failed.' : null)
    const { done, total } = taskCounts(tasks)
    const [verifyRound, setVerifyRound] = useState(0)

    const logLines = useMemo<LogLine[]>(
        () =>
            tasks.flatMap((task) =>
                task.logs.map((text, index) => {
                    const level = detectLevel(text)
                    return {
                        id: `${task.id}:${String(index)}`,
                        text: `${task.label}: ${text}`,
                        ...(level === undefined ? {} : { level }),
                    }
                })
            ),
        [tasks]
    )

    const title =
        !mine && identity === null
            ? 'Setup is running'
            : strategy === 'remote'
              ? 'Joining the cluster'
              : 'Installing Deployer'

    const overall =
        failure !== null
            ? ({ tone: 'fault', word: 'Stopped' } as const)
            : serverDone
              ? ({ tone: 'live', word: 'Installed' } as const)
              : completed
                ? ({ tone: 'motion', word: 'Switching the ingress' } as const)
                : events.length === 0
                  ? ({ tone: 'motion', word: 'Starting' } as const)
                  : ({ tone: 'motion', word: 'Running' } as const)

    return (
        <PageFrame>
            <PageHeader
                title={title}
                meta={<StatusMark tone={overall.tone} word={overall.word} />}
                description={
                    failure !== null
                        ? 'Setup stopped. The failing step is marked below.'
                        : serverDone
                          ? 'The platform is installed. The last two checks confirm it really answers before you continue.'
                          : strategy === 'remote'
                            ? 'This server is joining the cluster through its node agent. This usually takes a few seconds.'
                            : 'This usually takes about a minute. You can reload this page; progress is kept on the server.'
                }
            />

            {mine ? null : (
                <InlineAlert tone="info" title="Setup is already running">
                    It was started from another browser or tab, and you are
                    watching it live. Starting it again is blocked until it
                    finishes or fails.
                    {phase?.detail ? (
                        <span className="block">{phase.detail}</span>
                    ) : null}
                </InlineAlert>
            )}

            {reconnectAttempt > 0 && failure === null && !serverDone ? (
                <InlineAlert tone="warn" title="Reconnecting to setup">
                    The connection dropped (attempt {reconnectAttempt}). This is
                    expected while the cluster ingress takes over the entry
                    port. Your progress is kept, and the steps update as soon as
                    the connection is back.
                </InlineAlert>
            ) : null}

            {streamError !== null ? (
                <InlineAlert
                    tone="danger"
                    title="Stopped watching setup"
                    action={
                        <Button
                            size="sm"
                            iconStart={<RefreshCw aria-hidden />}
                            onClick={onReconnect}
                        >
                            Reconnect
                        </Button>
                    }
                >
                    {streamError}
                </InlineAlert>
            ) : null}

            <Panel
                title="Steps"
                meta={
                    total > 0
                        ? `${String(done)} of ${String(total)} reported done`
                        : undefined
                }
            >
                {total === 0 ? (
                    <div className="flex items-center gap-3 px-4 py-6">
                        <Spinner label="Waiting for setup" />
                        <p className="text-muted-foreground">
                            Waiting for the setup service to report its first
                            step.
                        </p>
                    </div>
                ) : (
                    <>
                        <div className="border-border border-b px-4 py-3">
                            <ProgressBar
                                value={(done / total) * 100}
                                label="Install steps reported done"
                                tone={
                                    failure !== null
                                        ? 'fault'
                                        : serverDone
                                          ? 'live'
                                          : 'motion'
                                }
                            />
                            <p className="text-muted-foreground mt-1.5">
                                Counts the steps announced so far; more can
                                appear as setup moves on.
                            </p>
                        </div>
                        <TaskList tasks={tasks} />
                    </>
                )}
            </Panel>

            {failure !== null ? (
                <FailureNotice
                    message={failure}
                    onRetry={onRetry}
                    onStartOver={
                        onStartOver && !isInFlight(phase?.phase)
                            ? onStartOver
                            : null
                    }
                />
            ) : serverDone ? (
                <FinalVerification
                    key={verifyRound}
                    strategy={strategy}
                    identity={identity}
                    onRetry={() => {
                        setVerifyRound((round) => round + 1)
                    }}
                />
            ) : null}

            {logLines.length > 0 ? (
                <Disclosure
                    key={failure === null ? 'running' : 'failed'}
                    title="Live output"
                    meta={`${String(logLines.length)} lines`}
                    defaultOpen={failure !== null}
                >
                    <LogViewer
                        label="Setup output"
                        lines={logLines}
                        height="min(50dvh, 360px)"
                    />
                </Disclosure>
            ) : null}
        </PageFrame>
    )
}

/**
 * The run stopped. Says which step and why (both come from the stream), and offers the recovery
 * that fits: a failed handover tore nothing down, so running it again is the honest fix, not
 * "start over and re-enter every choice".
 */
function FailureNotice({
    message,
    onRetry,
    onStartOver,
}: {
    message: string
    onRetry: (() => void) | null
    onStartOver: (() => void) | null
}) {
    const [retrying, setRetrying] = useState(false)
    const [note, setNote] = useState<string | null>(null)

    const retryStep = useCallback(async () => {
        setRetrying(true)
        setNote(null)
        try {
            const { accepted } = await retryHandover()
            if (accepted) {
                // A fresh page and a fresh stream: this tab's timeline still holds the error event,
                // and a re-sync from the server is the clean way to drop it.
                window.location.reload()
                return
            }
            setNote(
                'Setup is not in a failed state on the server, so there is nothing to retry. If it looks stuck, change your answers and start again.'
            )
        } catch (error: unknown) {
            setNote(getErrorMessage(error))
        }
        setRetrying(false)
    }, [])

    return (
        <InlineAlert tone="danger" title="Setup stopped">
            <div className="space-y-3">
                <CodeBlock
                    code={message}
                    label="Error message"
                    wrap
                    maxHeight="10rem"
                />
                <p>
                    Nothing was torn down, so the failed step can simply run
                    again.
                    {onRetry
                        ? ' You can also run the whole install again with the same answers.'
                        : ''}
                </p>
                <div className="flex flex-wrap gap-2">
                    <Button
                        variant="primary"
                        loading={retrying}
                        iconStart={<RefreshCw aria-hidden />}
                        onClick={() => {
                            void retryStep()
                        }}
                    >
                        Retry the failed step
                    </Button>
                    {onRetry ? (
                        <Button onClick={onRetry}>Run the install again</Button>
                    ) : null}
                    {onStartOver ? (
                        <Button variant="quiet" onClick={onStartOver}>
                            Change my answers
                        </Button>
                    ) : null}
                </div>
                {note === null ? null : <p>{note}</p>}
            </div>
        </InlineAlert>
    )
}

/**
 * The last two steps (does the API answer, does the dashboard answer) and the way out they unlock.
 *
 * Mounted only once the pipeline reported done, and re-mounted to retry: the verification's
 * deadline starts at mount, so a retry gets a fresh one. When it gives up the operator is NOT left
 * at a dead end: they can check again, or continue anyway. Continuing is deliberately possible only
 * AFTER a visible failure: a browser on a network that cannot resolve the platform's hostnames is a
 * real situation in which the platform itself is perfectly healthy.
 */
function FinalVerification({
    strategy,
    identity,
    onRetry,
}: {
    strategy: 'local' | 'remote'
    identity: RunIdentity | null
    onRetry: () => void
}) {
    const verification = usePlatformVerification()
    const [continueAnyway, setContinueAnyway] = useState(false)

    return (
        <Panel
            title="Does the platform answer?"
            description="Setup replaced its own entry point at the end, so the install being done does not yet prove the platform can be opened."
        >
            <TaskList tasks={verification.tasks} />
            <div className="border-border space-y-3 border-t px-4 py-3">
                {verification.passed ? (
                    <>
                        <StatusMark tone="live" word="Everything answers" />
                        <ContinueButton
                            strategy={strategy}
                            identity={identity}
                        />
                    </>
                ) : verification.failed ? (
                    <>
                        <InlineAlert
                            tone="danger"
                            title="The platform is not answering yet"
                        >
                            Setup finished, but a check above has not passed.
                            The ingress may still be loading its routes, or this
                            browser may not be able to resolve the platform’s
                            hostnames.
                        </InlineAlert>
                        <div className="flex flex-wrap gap-2">
                            <Button
                                variant="primary"
                                iconStart={<RefreshCw aria-hidden />}
                                onClick={onRetry}
                            >
                                Check again
                            </Button>
                            {continueAnyway ? null : (
                                <Button
                                    variant="quiet"
                                    onClick={() => {
                                        setContinueAnyway(true)
                                    }}
                                >
                                    Continue anyway
                                </Button>
                            )}
                        </div>
                        {continueAnyway ? (
                            <ContinueButton
                                strategy={strategy}
                                identity={identity}
                            />
                        ) : null}
                    </>
                ) : (
                    <p className="text-muted-foreground">
                        Waiting for the platform to answer. The check gives up
                        after {String(VERIFICATION_DEADLINE_MS / 1000)} seconds
                        ({verification.remainingSeconds} left).
                    </p>
                )}
            </div>
        </Panel>
    )
}

/**
 * The hand-off: sign the admin in (the session cookie is first-party on this origin, so it
 * carries to the dashboard on the same domain), then go where the SERVER says. Asked of the
 * server, with the same-origin rule as the fallback, so the operator can always leave this screen.
 */
function ContinueButton({
    strategy,
    identity,
}: {
    strategy: 'local' | 'remote'
    identity: RunIdentity | null
}) {
    const destination = usePostSetupDestination({ enabled: true })
    const url = destination.data?.url ?? resolvePostSetupRedirect()
    const isDashboard = destination.data?.kind === 'dashboard'
    const [signingIn, setSigningIn] = useState(false)
    const [error, setError] = useState<string | null>(null)

    const go = useCallback(async () => {
        // Flag the dashboard's first-load hint queue.
        markSetupComplete()
        if (strategy === 'remote' || identity === null) {
            window.location.assign(url)
            return
        }
        setSigningIn(true)
        setError(null)
        try {
            await signInWithEmail(identity)
            window.location.assign(url)
        } catch (cause: unknown) {
            setError(getErrorMessage(cause, 'Sign in failed'))
            setSigningIn(false)
        }
    }, [strategy, identity, url])

    return (
        <div className="space-y-2">
            <Button
                variant="primary"
                size="lg"
                loading={signingIn}
                onClick={() => {
                    void go()
                }}
            >
                {signingIn
                    ? 'Signing in'
                    : isDashboard
                      ? 'Continue to the dashboard'
                      : 'Finish setup'}
            </Button>
            {strategy === 'local' && identity === null ? (
                <p className="text-muted-foreground">
                    Sign in with the admin account you created. This tab
                    reloaded, so it no longer holds the password.
                </p>
            ) : null}
            {destination.data !== undefined && !isDashboard ? (
                <p className="text-muted-foreground">
                    No dashboard is running, so you will land on the API
                    console, where you can enable one.
                </p>
            ) : null}
            {error === null ? null : (
                <InlineAlert tone="danger" title="Could not sign in">
                    {error}. Your account exists; sign in from the dashboard
                    instead.
                </InlineAlert>
            )}
        </div>
    )
}
