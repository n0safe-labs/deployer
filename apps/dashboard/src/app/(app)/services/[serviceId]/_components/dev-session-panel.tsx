'use client'

import { useEffect, useRef, useState } from 'react'

import {
    Button,
    CodeBlock,
    ConfirmDialog,
    CopyButton,
    EmptyState,
    errorMessage,
    InlineAlert,
    KeyValueList,
    Panel,
    ReadError,
    SkeletonCard,
    StatusMark,
    Switch,
    Time,
} from '@deployer/ui/dashboard'

import {
    buildDevSessionCommands,
    capabilityAttribution,
    DEV_SESSION_REFUSAL_COPY,
    devSessionCapabilityAllowsStart,
    devSessionRefusalFromError,
    devSessionStateMark,
    formatExpiresIn,
    formatHeartbeatFreshness,
    formatSessionAge,
    isLiveDevSessionState,
    isTerminalDevSessionState,
} from '@/domains/dev-sessions/format'
import {
    useCurrentDevSession,
    useDevSessionHistory,
    useHeartbeatDevSession,
    useSetDevSessionCapability,
    useStartDevSession,
    useStopDevSession,
} from '@/domains/dev-sessions/hooks'
import {
    DEV_SESSION_KEEPALIVE_INTERVAL_MS,
    devSessionKeepaliveDecision,
    keepaliveStatusText,
} from '@/domains/dev-sessions/keepalive'
import {
    clearReveal,
    emptyRevealState,
    isAlreadyRunningReveal,
    revealFromStartResult,
    revealOnSessionChange,
    visibleRevealToken,
    type TokenRevealState,
} from '@/domains/dev-sessions/reveal'

import type { SetDevSessionCapabilityBody } from '@/domains/dev-sessions/types'

const START_CONSEQUENCE =
    'Start starts an isolated development workload with its own image tag and environment suffix. No production traffic is routed to it. A short-lived scoped token is shown once.'
const STOP_CONSEQUENCE =
    'Stop tears down the development workload, revokes its token, and records the stop in the ledger.'
const CAPABILITY_ON_CONSEQUENCE =
    'Turning this on allows short-lived isolated dev sessions for this service. It does not enable deployments or preview.'
const CAPABILITY_OFF_CONSEQUENCE =
    'No new development sessions can be started for this service until development is turned on again.'

type ConfirmKind = 'start' | 'stop' | 'capability-on' | 'capability-off' | null

/**
 * The dev-mode console for one service: the live session (if any), its
 * one-time token reveal, copyable developer commands and the per-service
 * development capability.
 *
 * No polling: age, TTL and heartbeat freshness are computed from the last
 * `current` read at render, and every write invalidates that read. The token
 * from `start` is held only in this component's state (`reveal` below) and
 * cleared on dismiss, on session change, on stop, and with the component on
 * unmount — never in a query, storage, the URL or a log.
 */
export function DevSessionPanel({ serviceId }: { serviceId: string }) {
    const query = useCurrentDevSession(serviceId)
    const [reveal, setReveal] = useState<TokenRevealState>(emptyRevealState)
    const [confirm, setConfirm] = useState<ConfirmKind>(null)

    const start = useStartDevSession(serviceId, {
        onSuccess: (result) => {
            setReveal(revealFromStartResult(result))
        },
    })
    const stop = useStopDevSession(serviceId, {
        onSuccess: () => {
            setReveal(clearReveal())
        },
    })
    const setCapability = useSetDevSessionCapability(serviceId)
    const [now, setNow] = useState(() => new Date())
    const lastAttemptRef = useRef<Date | null>(null)
    const heartbeat = useHeartbeatDevSession({
        onSuccess: () => {
            setNow(new Date())
        },
    })
    const heartbeatRef = useRef(heartbeat)
    heartbeatRef.current = heartbeat

    const data = query.data
    const session = data?.session ?? null
    const capability = data?.capability ?? null
    const currentSessionId = session?.id ?? null
    const historyQuery = useDevSessionHistory(serviceId, currentSessionId)

    // A reveal belongs to one session; when the read moves to another (or
    // none), the token is forgotten before it can be shown for the wrong row.
    useEffect(() => {
        queueMicrotask(() => {
            setReveal((previous) =>
                revealOnSessionChange(previous, currentSessionId)
            )
        })
    }, [currentSessionId])

    const allowsStart = devSessionCapabilityAllowsStart(capability)
    const live = session !== null && isLiveDevSessionState(session.state)
    const token = visibleRevealToken(reveal, currentSessionId)
    const alreadyRunning = isAlreadyRunningReveal(reveal, currentSessionId)

    const sessionId = session?.id ?? null
    const sessionState = session?.state ?? null
    const tokenExpiresAt = session?.tokenExpiresAt ?? null
    const lastHeartbeatAt = session?.lastHeartbeatAt ?? null

    // Bounded keepalive: only while the panel still holds the one-time token
    // and the session is live. Stops on unmount, stop, session change, or
    // reveal dismissal; errors surface through the same refusal alert.
    useEffect(() => {
        lastAttemptRef.current = null
        if (
            token === null ||
            sessionId === null ||
            sessionState === null ||
            !live ||
            !isLiveDevSessionState(sessionState)
        ) {
            return
        }
        const tick = () => {
            const currentNow = new Date()
            setNow(currentNow)
            const currentHeartbeat = heartbeatRef.current
            const decision = devSessionKeepaliveDecision({
                sessionId,
                state: sessionState,
                token,
                tokenExpiresAt,
                lastHeartbeatAt,
                now: currentNow,
                lastAttemptAt: lastAttemptRef.current,
                inFlight: currentHeartbeat.pending,
            })
            if (!decision.shouldSend) return
            lastAttemptRef.current = currentNow
            currentHeartbeat.mutate({ sessionId, token })
        }
        tick()
        const timer = setInterval(tick, DEV_SESSION_KEEPALIVE_INTERVAL_MS)
        return () => {
            clearInterval(timer)
            lastAttemptRef.current = null
        }
    }, [live, sessionId, sessionState, token, tokenExpiresAt, lastHeartbeatAt])

    const keepaliveDecision = devSessionKeepaliveDecision({
        sessionId,
        state: sessionState,
        token,
        tokenExpiresAt,
        lastHeartbeatAt,
        now,
        lastAttemptAt: lastAttemptRef.current,
        inFlight: heartbeat.pending,
    })

    const mutationError =
        start.error ??
        stop.error ??
        setCapability.error ??
        heartbeat.error ??
        null
    const refusal = devSessionRefusalFromError(mutationError)

    function capabilityBody(enabled: boolean): SetDevSessionCapabilityBody {
        return {
            environment: 'development',
            kind: capability?.kind ?? 'development',
            enabled,
            allowDeployment: capability?.allowDeployment ?? false,
            allowPreview: capability?.allowPreview ?? false,
            allowDevSession: enabled,
        }
    }

    const startButton = (
        <Button
            variant="primary"
            disabled={!allowsStart}
            title={
                allowsStart
                    ? undefined
                    : DEV_SESSION_REFUSAL_COPY.development_not_enabled
            }
            onClick={() => {
                setConfirm('start')
            }}
        >
            Start dev session
        </Button>
    )

    const queryRefusal = devSessionRefusalFromError(query.error)

    let body
    if (data === undefined) {
        body = query.isPending ? (
            <div className="p-4">
                <SkeletonCard lines={3} />
            </div>
        ) : queryRefusal !== null ? (
            <div className="p-4">
                <InlineAlert tone="danger" title={queryRefusal.text}>
                    {queryRefusal.reason !== null ? (
                        <p>{queryRefusal.reason}</p>
                    ) : null}
                    <p className="font-mono text-xs">
                        Code: {queryRefusal.code}
                    </p>
                </InlineAlert>
            </div>
        ) : (
            <div className="p-4">
                <ReadError
                    what="the development session"
                    onRetry={() => void query.refetch()}
                />
            </div>
        )
    } else {
        const commands =
            session !== null && live ? buildDevSessionCommands(session) : null
        const attribution = capabilityAttribution(capability)
        body = (
            <div className="space-y-4 p-4">
                {mutationError !== null ? (
                    refusal !== null ? (
                        <InlineAlert tone="danger" title={refusal.text}>
                            {refusal.reason !== null ? (
                                <p>{refusal.reason}</p>
                            ) : null}
                            <p className="font-mono text-xs">
                                Code: {refusal.code}
                            </p>
                        </InlineAlert>
                    ) : (
                        <InlineAlert
                            tone="danger"
                            title="The change could not be completed"
                        >
                            {errorMessage(mutationError)}
                        </InlineAlert>
                    )
                ) : null}

                {token !== null ? (
                    <div className="space-y-2">
                        <InlineAlert
                            tone="warn"
                            title="Copy this token now — it is shown once and will not be shown again."
                            action={
                                <Button
                                    size="sm"
                                    variant="secondary"
                                    onClick={() => {
                                        setReveal(clearReveal())
                                    }}
                                >
                                    Dismiss
                                </Button>
                            }
                        >
                            <span className="flex flex-wrap items-center gap-2">
                                <span className="font-mono text-sm break-all">
                                    {token}
                                </span>
                                <CopyButton
                                    value={token}
                                    label="dev session token"
                                />
                            </span>
                            {session !== null ? (
                                <p>
                                    Token expires{' '}
                                    <Time value={session.tokenExpiresAt} />.
                                </p>
                            ) : null}
                        </InlineAlert>
                    </div>
                ) : alreadyRunning ? (
                    <InlineAlert tone="info" title="Already running">
                        A dev session is already running — the original token
                        cannot be shown again; stop the session to issue a new
                        one.
                    </InlineAlert>
                ) : null}

                {session === null ? (
                    <EmptyState
                        title="No development session"
                        hint="Starting one runs an isolated development workload for this service, with its own image tag and environment suffix. No production traffic is routed to it."
                        action={startButton}
                    />
                ) : (
                    <>
                        <KeyValueList
                            items={[
                                {
                                    label: 'State',
                                    value: (
                                        <StatusMark
                                            {...devSessionStateMark(
                                                session.state
                                            )}
                                        />
                                    ),
                                },
                                {
                                    label: 'Age',
                                    value: formatSessionAge(
                                        session.startedAt,
                                        new Date()
                                    ),
                                },
                                {
                                    label: 'Expires',
                                    value: (
                                        <>
                                            <Time value={session.expiresAt} /> (
                                            {formatExpiresIn(
                                                session.expiresAt,
                                                new Date()
                                            )}{' '}
                                            remaining)
                                        </>
                                    ),
                                },
                                {
                                    label: 'Token expires',
                                    value: (
                                        <Time value={session.tokenExpiresAt} />
                                    ),
                                },
                                {
                                    label: 'Heartbeat',
                                    value: formatHeartbeatFreshness(
                                        session.lastHeartbeatAt,
                                        now
                                    ),
                                },
                                {
                                    label: 'Keepalive',
                                    value: keepaliveStatusText(
                                        keepaliveDecision
                                    ),
                                },
                                {
                                    label: 'Environment suffix',
                                    value: session.environmentSuffix,
                                    mono: true,
                                },
                                {
                                    label: 'Image tag',
                                    value: session.imageTag,
                                    mono: true,
                                },
                                {
                                    label: 'Workload',
                                    value: session.workloadRef,
                                    mono: true,
                                    hidden: session.workloadRef === null,
                                },
                                {
                                    label: 'Started',
                                    value: session.startedAt ? (
                                        <Time value={session.startedAt} />
                                    ) : null,
                                    hidden: session.startedAt === null,
                                },
                                {
                                    label: 'Stop reason',
                                    value: session.stopReason,
                                    hidden: session.stopReason === null,
                                },
                                {
                                    label: 'Session id',
                                    value: session.id,
                                    mono: true,
                                },
                            ]}
                        />

                        <div className="space-y-2">
                            <h3 className="text-sm font-medium">Log tail</h3>
                            {session.logTail.length === 0 ? (
                                <p className="text-muted-foreground text-sm">
                                    No log lines yet.
                                </p>
                            ) : (
                                <CodeBlock
                                    label="Development session log tail"
                                    code={session.logTail.join('\n')}
                                    copy={false}
                                    wrap
                                    maxHeight="12rem"
                                />
                            )}
                        </div>

                        <div className="space-y-2">
                            <h3 className="text-sm font-medium">
                                Session history
                            </h3>
                            {historyQuery.isError ? (
                                <InlineAlert
                                    tone="warn"
                                    title="Session history is unavailable"
                                >
                                    <p>{errorMessage(historyQuery.error)}</p>
                                </InlineAlert>
                            ) : historyQuery.isPending ? (
                                <p className="text-muted-foreground text-sm">
                                    Reading session history…
                                </p>
                            ) : historyQuery.data.events.length === 0 ? (
                                <p className="text-muted-foreground text-sm">
                                    No history events recorded yet.
                                </p>
                            ) : (
                                <>
                                    <ul className="bg-muted/40 max-h-56 space-y-1 overflow-auto rounded p-2 font-mono text-xs">
                                        {historyQuery.data.events.map(
                                            (event) => (
                                                <li key={event.id}>
                                                    <span className="text-muted-foreground">
                                                        <Time
                                                            value={event.at}
                                                        />
                                                    </span>{' '}
                                                    <span>
                                                        {event.eventType}
                                                    </span>
                                                    {event.reason !== null
                                                        ? ` — ${event.reason}`
                                                        : ''}
                                                </li>
                                            )
                                        )}
                                    </ul>
                                    {historyQuery.data.commands.length > 0 ? (
                                        <div className="space-y-1">
                                            <h4 className="text-xs font-medium">
                                                Commands & exits
                                            </h4>
                                            <ul className="bg-muted/40 max-h-40 space-y-1 overflow-auto rounded p-2 font-mono text-xs">
                                                {historyQuery.data.commands.map(
                                                    (entry) => (
                                                        <li key={entry.id}>
                                                            {entry.command !==
                                                            null
                                                                ? `$ ${entry.command}`
                                                                : `exit=${
                                                                      entry.exitCode ??
                                                                      'unknown'
                                                                  }`}
                                                            {entry.command !==
                                                                null &&
                                                            entry.exitCode !==
                                                                null
                                                                ? ` → exit=${String(entry.exitCode)}`
                                                                : ''}
                                                        </li>
                                                    )
                                                )}
                                            </ul>
                                        </div>
                                    ) : null}
                                </>
                            )}
                        </div>

                        {commands !== null ? (
                            <div className="space-y-2">
                                <CodeBlock
                                    label="Developer commands"
                                    code={`${commands.attach}\n${commands.heartbeat}`}
                                    lang="shell"
                                    maxHeight="12rem"
                                />
                                {token !== null ? (
                                    <p className="text-muted-foreground text-sm">
                                        The commands use a{' '}
                                        <span className="font-mono">
                                            &lt;token&gt;
                                        </span>{' '}
                                        placeholder — paste the token from the
                                        one-time reveal above.
                                    </p>
                                ) : null}
                            </div>
                        ) : null}
                    </>
                )}

                <div className="flex flex-wrap items-center gap-2">
                    {live ? (
                        <Button
                            variant="danger"
                            disabled={session.state === 'stopping'}
                            onClick={() => {
                                setConfirm('stop')
                            }}
                        >
                            Stop dev session
                        </Button>
                    ) : session !== null &&
                      isTerminalDevSessionState(session.state) ? (
                        startButton
                    ) : null}
                </div>

                <div className="border-border space-y-3 border-t pt-4">
                    <h3 className="text-sm font-medium">
                        Development capability
                    </h3>
                    {capability !== null ? (
                        <KeyValueList
                            items={[
                                {
                                    label: 'Development',
                                    value: (
                                        <StatusMark
                                            tone={allowsStart ? 'live' : 'idle'}
                                            word={
                                                allowsStart
                                                    ? 'Enabled'
                                                    : 'Not enabled'
                                            }
                                        />
                                    ),
                                },
                                {
                                    label: 'Kind',
                                    value: capability.kind,
                                    mono: true,
                                },
                                {
                                    label: 'Allows deployments',
                                    value: capability.allowDeployment
                                        ? 'Yes'
                                        : 'No',
                                },
                                {
                                    label: 'Allows preview',
                                    value: capability.allowPreview
                                        ? 'Yes'
                                        : 'No',
                                },
                                {
                                    label: 'Allows dev sessions',
                                    value: capability.allowDevSession
                                        ? 'Yes'
                                        : 'No',
                                },
                            ]}
                        />
                    ) : null}
                    {attribution !== null ? (
                        <p className="text-muted-foreground text-sm">
                            {attribution}
                        </p>
                    ) : null}
                    {!allowsStart ? (
                        <InlineAlert
                            tone="warn"
                            title={
                                DEV_SESSION_REFUSAL_COPY.development_not_enabled
                            }
                        >
                            Development is off for this service, so dev sessions
                            cannot be started.
                        </InlineAlert>
                    ) : null}
                    <Switch
                        checked={allowsStart}
                        disabled={setCapability.pending}
                        onCheckedChange={(checked) => {
                            setConfirm(
                                checked ? 'capability-on' : 'capability-off'
                            )
                        }}
                        label="Enable development for this service"
                        description={CAPABILITY_ON_CONSEQUENCE}
                    />
                </div>
            </div>
        )
    }

    const startRefusal = devSessionRefusalFromError(start.error)
    const stopRefusal = devSessionRefusalFromError(stop.error)

    return (
        <>
            <Panel
                title="Development session"
                description="An isolated, short-lived development workload for this service. No production traffic is routed to it."
            >
                {body}
            </Panel>

            <ConfirmDialog
                open={confirm === 'start'}
                onOpenChange={(open) => {
                    if (!open) setConfirm(null)
                }}
                title="Start a development session?"
                consequence={START_CONSEQUENCE}
                confirmLabel="Start dev session"
                destructive={false}
                pending={start.pending}
                onConfirm={async () => {
                    await start.mutateAsync()
                }}
            >
                {startRefusal !== null ? (
                    <p>
                        {startRefusal.text}
                        {startRefusal.reason !== null
                            ? ` ${startRefusal.reason}`
                            : ''}
                    </p>
                ) : null}
            </ConfirmDialog>

            <ConfirmDialog
                open={confirm === 'stop'}
                onOpenChange={(open) => {
                    if (!open) setConfirm(null)
                }}
                title="Stop the development session?"
                consequence={STOP_CONSEQUENCE}
                confirmLabel="Stop dev session"
                destructive
                pending={stop.pending}
                onConfirm={async () => {
                    await stop.mutateAsync()
                }}
            >
                {stopRefusal !== null ? (
                    <p>
                        {stopRefusal.text}
                        {stopRefusal.reason !== null
                            ? ` ${stopRefusal.reason}`
                            : ''}
                    </p>
                ) : null}
            </ConfirmDialog>

            <ConfirmDialog
                open={confirm === 'capability-on'}
                onOpenChange={(open) => {
                    if (!open) setConfirm(null)
                }}
                title="Enable development for this service?"
                consequence={CAPABILITY_ON_CONSEQUENCE}
                confirmLabel="Enable development"
                destructive={false}
                pending={setCapability.pending}
                onConfirm={async () => {
                    await setCapability.mutateAsync(capabilityBody(true))
                }}
            />

            <ConfirmDialog
                open={confirm === 'capability-off'}
                onOpenChange={(open) => {
                    if (!open) setConfirm(null)
                }}
                title="Disable development for this service?"
                consequence={CAPABILITY_OFF_CONSEQUENCE}
                confirmLabel="Disable development"
                destructive
                pending={setCapability.pending}
                onConfirm={async () => {
                    await setCapability.mutateAsync(capabilityBody(false))
                }}
            />
        </>
    )
}
