'use client'

import { useState } from 'react'

import {
    Badge,
    Button,
    CopyButton,
    Field,
    InlineAlert,
    Panel,
    StatusMark,
    TextInput,
} from '@deployer/ui/dashboard'

import { useCan } from '@/domains/access/hooks/use-can'
import { browserApiOrigin } from '@/lib/api/api-url'

import { heartbeatCopy } from './copy'
import {
    useCreateHeartbeatMonitor,
    useDeleteHeartbeatMonitor,
    useHeartbeatEvaluatorStatus,
    useHeartbeatMonitorHistory,
    useHeartbeatMonitorTimeline,
    useHeartbeatMonitors,
    usePauseHeartbeatMonitor,
    useResumeHeartbeatMonitor,
    useRevokeHeartbeatMonitor,
    useRotateHeartbeatToken,
} from './hooks'
import {
    absoluteHeartbeatPingUrl,
    formatHeartbeatPing,
    formatHeartbeatTimelineEvent,
    heartbeatEventKindLabel,
    heartbeatEventKindTone,
    heartbeatStateLabel,
    heartbeatStateTone,
    heartbeatStatusLabel,
    heartbeatStatusTone,
    heartbeatTimingLabel,
} from './model'

function errorMessage(error: unknown, fallback: string): string {
    return error instanceof Error && error.message.length > 0
        ? error.message
        : fallback
}

/**
 * Heartbeat/dead-man monitors panel.
 *
 * Renders persisted server state only: no polling loops, no invented healthy
 * rows. The one-time ping URL is kept in local state after create/rotate and
 * never fetched again; list/get never carry a token. Reads stay available to
 * `registry:write`; create and monitor actions are gated on `settings:manage`.
 */
export function HeartbeatMonitorsPanel() {
    const canWrite = useCan('settings:manage')
    const monitors = useHeartbeatMonitors()
    const evaluator = useHeartbeatEvaluatorStatus()
    const create = useCreateHeartbeatMonitor()
    const remove = useDeleteHeartbeatMonitor()
    const pause = usePauseHeartbeatMonitor()
    const resume = useResumeHeartbeatMonitor()
    const revoke = useRevokeHeartbeatMonitor()
    const rotate = useRotateHeartbeatToken()

    const [name, setName] = useState('')
    const [description, setDescription] = useState('')
    const [intervalText, setIntervalText] = useState('60')
    const [graceText, setGraceText] = useState('30')
    const [selectedId, setSelectedId] = useState<string | null>(null)
    const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null)
    const [actionError, setActionError] = useState<string | null>(null)
    const [pingSecret, setPingSecret] = useState<{
        readonly monitorName: string
        readonly pingUrl: string
    } | null>(null)

    const items = monitors.data?.items ?? []
    const selected = items.find((monitor) => monitor.id === selectedId) ?? null
    const inspectedId = selected === null ? null : selected.id
    const history = useHeartbeatMonitorHistory(inspectedId)
    const timeline = useHeartbeatMonitorTimeline(inspectedId)
    const nowIso = new Date().toISOString()

    const submitCreate = () => {
        const interval = Number(intervalText)
        const grace = Number(graceText)
        if (!Number.isInteger(interval) || !Number.isInteger(grace)) {
            setActionError(heartbeatCopy.createInvalid)
            return
        }
        create.mutate(
            {
                name,
                description,
                projectId: null,
                serviceId: null,
                expectedIntervalSeconds: interval,
                graceSeconds: grace,
            },
            {
                onSuccess: (created) => {
                    setActionError(null)
                    setPingSecret({
                        monitorName: created.monitor.name,
                        pingUrl: absoluteHeartbeatPingUrl(
                            created.ping.pingUrl,
                            browserApiOrigin()
                        ),
                    })
                    setSelectedId(created.monitor.id)
                    setName('')
                    setDescription('')
                },
                onError: (error) => {
                    setActionError(
                        errorMessage(error, heartbeatCopy.createRefused)
                    )
                },
            }
        )
    }

    const runMonitorAction = (
        mutate: (
            id: string,
            options: {
                readonly onSuccess: () => void
                readonly onError: (error: unknown) => void
            }
        ) => void,
        id: string,
        onSuccess?: () => void
    ) => {
        mutate(id, {
            onSuccess: () => {
                setActionError(null)
                onSuccess?.()
            },
            onError: (error) => {
                setActionError(errorMessage(error, heartbeatCopy.actionRefused))
            },
        })
    }

    const evaluatorTone = evaluator.data?.running === true ? 'live' : 'idle'
    const evaluatorWord =
        evaluator.data?.running === true
            ? heartbeatCopy.evaluatorRunning
            : heartbeatCopy.evaluatorIdle
    const evaluatorLastSuccess =
        evaluator.data?.lastSuccessAt ?? heartbeatCopy.evaluatorNever
    const evaluatorLastError =
        evaluator.data?.lastError ?? heartbeatCopy.evaluatorNoError
    const evaluatorCounts =
        evaluator.data === undefined
            ? heartbeatCopy.loading
            : heartbeatCopy.evaluatorCounts(
                  evaluator.data.evaluatedMonitors,
                  evaluator.data.transitions
              )

    return (
        <div className="space-y-6">
            <Panel
                title={heartbeatCopy.evaluatorTitle}
                description={heartbeatCopy.evaluatorDescription}
                padded
            >
                {evaluator.isPending ? (
                    <p className="text-muted-foreground text-sm">
                        {heartbeatCopy.loading}
                    </p>
                ) : evaluator.isError ? (
                    <InlineAlert
                        tone="danger"
                        title={heartbeatCopy.monitorsError}
                    >
                        {errorMessage(
                            evaluator.error,
                            heartbeatCopy.monitorsError
                        )}
                    </InlineAlert>
                ) : (
                    <div className="space-y-2 text-sm">
                        <div className="flex flex-wrap items-center gap-3">
                            <StatusMark
                                tone={evaluatorTone}
                                word={evaluatorWord}
                            />
                            <span>{evaluatorCounts}</span>
                        </div>
                        <div className="text-muted-foreground flex flex-wrap gap-x-4 gap-y-1 text-xs">
                            <span>
                                {`${heartbeatCopy.evaluatorLastSuccessLabel}: ${evaluatorLastSuccess}`}
                            </span>
                            <span>
                                {`${heartbeatCopy.evaluatorLastErrorLabel}: ${evaluatorLastError}`}
                            </span>
                        </div>
                    </div>
                )}
            </Panel>

            <Panel
                title={heartbeatCopy.panelTitle}
                description={heartbeatCopy.panelDescription}
                padded
            >
                <div className="space-y-4">
                    {canWrite ? null : (
                        <InlineAlert
                            tone="info"
                            title={heartbeatCopy.readOnlyTitle}
                        >
                            {heartbeatCopy.readOnlyHint}
                        </InlineAlert>
                    )}
                    {canWrite ? (
                        <div className="space-y-3 rounded-lg border p-3">
                            <h3 className="text-sm font-medium">
                                {heartbeatCopy.createTitle}
                            </h3>
                            <div className="grid gap-3 md:grid-cols-2">
                                <Field label={heartbeatCopy.createNameLabel}>
                                    <TextInput
                                        value={name}
                                        placeholder={
                                            heartbeatCopy.createNamePlaceholder
                                        }
                                        onChange={(event) => {
                                            setName(event.target.value)
                                        }}
                                    />
                                </Field>
                                <Field
                                    label={heartbeatCopy.createDescriptionLabel}
                                >
                                    <TextInput
                                        value={description}
                                        placeholder={
                                            heartbeatCopy.createDescriptionPlaceholder
                                        }
                                        onChange={(event) => {
                                            setDescription(event.target.value)
                                        }}
                                    />
                                </Field>
                                <Field
                                    label={heartbeatCopy.createIntervalLabel}
                                    hint={heartbeatCopy.createIntervalHint}
                                >
                                    <TextInput
                                        value={intervalText}
                                        inputMode="numeric"
                                        onChange={(event) => {
                                            setIntervalText(event.target.value)
                                        }}
                                    />
                                </Field>
                                <Field
                                    label={heartbeatCopy.createGraceLabel}
                                    hint={heartbeatCopy.createGraceHint}
                                >
                                    <TextInput
                                        value={graceText}
                                        inputMode="numeric"
                                        onChange={(event) => {
                                            setGraceText(event.target.value)
                                        }}
                                    />
                                </Field>
                            </div>
                            {actionError === null ? null : (
                                <InlineAlert
                                    tone="danger"
                                    title={heartbeatCopy.createRefused}
                                >
                                    {actionError}
                                </InlineAlert>
                            )}
                            <Button
                                variant="primary"
                                loading={create.isPending}
                                onClick={submitCreate}
                            >
                                {heartbeatCopy.createSubmit}
                            </Button>
                        </div>
                    ) : null}

                    {pingSecret === null ? null : (
                        <div className="space-y-2 rounded-lg border p-3">
                            <h3 className="text-sm font-medium">
                                {heartbeatCopy.pingSecretTitle}
                            </h3>
                            <p className="text-muted-foreground text-sm">
                                {heartbeatCopy.pingSecretDescription}
                            </p>
                            <div className="flex flex-wrap items-center gap-2">
                                <TextInput
                                    mono
                                    readOnly
                                    value={pingSecret.pingUrl}
                                    aria-label={heartbeatCopy.pingSecretTitle}
                                />
                                <CopyButton
                                    value={pingSecret.pingUrl}
                                    label={heartbeatCopy.copyPingUrl}
                                />
                                <Badge>
                                    {heartbeatCopy.pingSecretShownOnce}
                                </Badge>
                            </div>
                        </div>
                    )}

                    <div className="space-y-2">
                        <h3 className="text-sm font-medium">
                            {heartbeatCopy.monitorListTitle}
                        </h3>
                        {monitors.isPending ? (
                            <p className="text-muted-foreground text-sm">
                                {heartbeatCopy.loading}
                            </p>
                        ) : monitors.isError ? (
                            <InlineAlert
                                tone="danger"
                                title={heartbeatCopy.monitorsError}
                            >
                                {errorMessage(
                                    monitors.error,
                                    heartbeatCopy.monitorsError
                                )}
                            </InlineAlert>
                        ) : items.length === 0 ? (
                            <p className="text-muted-foreground text-sm">
                                {heartbeatCopy.monitorListEmpty}
                            </p>
                        ) : (
                            <ul className="divide-y">
                                {items.map((monitor) => {
                                    const intervalText = `${heartbeatCopy.intervalLabel} ${heartbeatCopy.seconds(monitor.expectedIntervalSeconds)}`
                                    const graceTextValue = `${heartbeatCopy.graceLabel} ${heartbeatCopy.seconds(monitor.graceSeconds)}`
                                    const lastPingText = `${heartbeatCopy.lastPingLabel} ${monitor.lastPingAt ?? heartbeatCopy.neverPinged}`
                                    const timingText = `${heartbeatCopy.timingLabel} ${heartbeatTimingLabel(monitor, nowIso)}`
                                    const confirming =
                                        confirmDeleteId === monitor.id
                                    return (
                                        <li
                                            key={monitor.id}
                                            className="flex flex-wrap items-start justify-between gap-3 py-3"
                                        >
                                            <div className="space-y-1">
                                                <button
                                                    type="button"
                                                    className="text-left text-sm font-medium hover:underline"
                                                    aria-label={heartbeatCopy.monitorAria(
                                                        monitor.name
                                                    )}
                                                    onClick={() => {
                                                        setSelectedId(
                                                            monitor.id
                                                        )
                                                    }}
                                                >
                                                    {monitor.name}
                                                </button>
                                                <div className="text-muted-foreground flex flex-wrap items-center gap-2 text-xs">
                                                    <StatusMark
                                                        tone={heartbeatStateTone(
                                                            monitor.state
                                                        )}
                                                        word={heartbeatStateLabel(
                                                            monitor.state
                                                        )}
                                                    />
                                                    <StatusMark
                                                        tone={heartbeatStatusTone(
                                                            monitor.status
                                                        )}
                                                        word={heartbeatStatusLabel(
                                                            monitor.status
                                                        )}
                                                    />
                                                    <span>{intervalText}</span>
                                                    <span>
                                                        {graceTextValue}
                                                    </span>
                                                    <span>{lastPingText}</span>
                                                    <span>{timingText}</span>
                                                </div>
                                            </div>
                                            {canWrite ? (
                                                <div className="flex flex-wrap items-center gap-2">
                                                    {monitor.status ===
                                                    'active' ? (
                                                        <Button
                                                            size="sm"
                                                            onClick={() => {
                                                                runMonitorAction(
                                                                    (
                                                                        id,
                                                                        options
                                                                    ) =>
                                                                        pause.mutate(
                                                                            id,
                                                                            options
                                                                        ),
                                                                    monitor.id
                                                                )
                                                            }}
                                                        >
                                                            {
                                                                heartbeatCopy.pause
                                                            }
                                                        </Button>
                                                    ) : null}
                                                    {monitor.status ===
                                                    'paused' ? (
                                                        <Button
                                                            size="sm"
                                                            onClick={() => {
                                                                runMonitorAction(
                                                                    (
                                                                        id,
                                                                        options
                                                                    ) =>
                                                                        resume.mutate(
                                                                            id,
                                                                            options
                                                                        ),
                                                                    monitor.id
                                                                )
                                                            }}
                                                        >
                                                            {
                                                                heartbeatCopy.resume
                                                            }
                                                        </Button>
                                                    ) : null}
                                                    {monitor.status !==
                                                    'revoked' ? (
                                                        <Button
                                                            size="sm"
                                                            variant="quiet"
                                                            onClick={() => {
                                                                runMonitorAction(
                                                                    (
                                                                        id,
                                                                        options
                                                                    ) =>
                                                                        revoke.mutate(
                                                                            id,
                                                                            options
                                                                        ),
                                                                    monitor.id
                                                                )
                                                            }}
                                                        >
                                                            {
                                                                heartbeatCopy.revoke
                                                            }
                                                        </Button>
                                                    ) : null}
                                                    {monitor.status !==
                                                    'revoked' ? (
                                                        <Button
                                                            size="sm"
                                                            variant="quiet"
                                                            onClick={() => {
                                                                rotate.mutate(
                                                                    monitor.id,
                                                                    {
                                                                        onSuccess:
                                                                            (
                                                                                rotated
                                                                            ) => {
                                                                                setActionError(
                                                                                    null
                                                                                )
                                                                                setPingSecret(
                                                                                    {
                                                                                        monitorName:
                                                                                            rotated
                                                                                                .monitor
                                                                                                .name,
                                                                                        pingUrl:
                                                                                            absoluteHeartbeatPingUrl(
                                                                                                rotated
                                                                                                    .ping
                                                                                                    .pingUrl,
                                                                                                browserApiOrigin()
                                                                                            ),
                                                                                    }
                                                                                )
                                                                                setSelectedId(
                                                                                    rotated
                                                                                        .monitor
                                                                                        .id
                                                                                )
                                                                            },
                                                                        onError:
                                                                            (
                                                                                error
                                                                            ) => {
                                                                                setActionError(
                                                                                    errorMessage(
                                                                                        error,
                                                                                        heartbeatCopy.actionRefused
                                                                                    )
                                                                                )
                                                                            },
                                                                    }
                                                                )
                                                            }}
                                                        >
                                                            {
                                                                heartbeatCopy.rotateToken
                                                            }
                                                        </Button>
                                                    ) : null}
                                                    {confirming ? (
                                                        <>
                                                            <Button
                                                                size="sm"
                                                                variant="danger"
                                                                loading={
                                                                    remove.isPending
                                                                }
                                                                onClick={() => {
                                                                    remove.mutate(
                                                                        monitor.id,
                                                                        {
                                                                            onSuccess:
                                                                                () => {
                                                                                    setConfirmDeleteId(
                                                                                        null
                                                                                    )
                                                                                    setActionError(
                                                                                        null
                                                                                    )
                                                                                    if (
                                                                                        selectedId ===
                                                                                        monitor.id
                                                                                    ) {
                                                                                        setSelectedId(
                                                                                            null
                                                                                        )
                                                                                    }
                                                                                },
                                                                            onError:
                                                                                (
                                                                                    error
                                                                                ) => {
                                                                                    setActionError(
                                                                                        errorMessage(
                                                                                            error,
                                                                                            heartbeatCopy.actionRefused
                                                                                        )
                                                                                    )
                                                                                },
                                                                        }
                                                                    )
                                                                }}
                                                            >
                                                                {
                                                                    heartbeatCopy.deleteConfirmAction
                                                                }
                                                            </Button>
                                                            <Button
                                                                size="sm"
                                                                variant="quiet"
                                                                onClick={() => {
                                                                    setConfirmDeleteId(
                                                                        null
                                                                    )
                                                                }}
                                                            >
                                                                {
                                                                    heartbeatCopy.cancel
                                                                }
                                                            </Button>
                                                        </>
                                                    ) : (
                                                        <Button
                                                            size="sm"
                                                            variant="quiet"
                                                            onClick={() => {
                                                                setConfirmDeleteId(
                                                                    monitor.id
                                                                )
                                                            }}
                                                        >
                                                            {
                                                                heartbeatCopy.delete
                                                            }
                                                        </Button>
                                                    )}
                                                </div>
                                            ) : null}
                                            {canWrite && confirming ? (
                                                <p className="text-fault w-full text-xs">
                                                    {
                                                        heartbeatCopy.deleteConfirm
                                                    }
                                                </p>
                                            ) : null}
                                        </li>
                                    )
                                })}
                            </ul>
                        )}
                        <p className="text-muted-foreground text-xs">
                            {heartbeatCopy.unknownStateNote}
                        </p>
                    </div>
                </div>
            </Panel>

            <Panel
                title={heartbeatCopy.historyTitle}
                description={heartbeatCopy.selectMonitor}
                padded
            >
                {selected === null ? (
                    <p className="text-muted-foreground text-sm">
                        {heartbeatCopy.selectMonitor}
                    </p>
                ) : (
                    <div className="space-y-4">
                        <div className="space-y-2">
                            <h3 className="text-sm font-medium">
                                {heartbeatCopy.historyTitle}
                            </h3>
                            {history.isPending ? (
                                <p className="text-muted-foreground text-sm">
                                    {heartbeatCopy.loading}
                                </p>
                            ) : history.isError ? (
                                <InlineAlert
                                    tone="danger"
                                    title={heartbeatCopy.historyError}
                                >
                                    {errorMessage(
                                        history.error,
                                        heartbeatCopy.historyError
                                    )}
                                </InlineAlert>
                            ) : (history.data?.items.length ?? 0) === 0 ? (
                                <p className="text-muted-foreground text-sm">
                                    {heartbeatCopy.historyEmpty}
                                </p>
                            ) : (
                                <ul className="space-y-1 text-xs">
                                    {(history.data?.items ?? []).map((ping) => (
                                        <li key={ping.id}>
                                            {formatHeartbeatPing(ping)}
                                        </li>
                                    ))}
                                </ul>
                            )}
                        </div>
                        <div className="space-y-2">
                            <h3 className="text-sm font-medium">
                                {heartbeatCopy.timelineTitle}
                            </h3>
                            {timeline.isPending ? (
                                <p className="text-muted-foreground text-sm">
                                    {heartbeatCopy.loading}
                                </p>
                            ) : timeline.isError ? (
                                <InlineAlert
                                    tone="danger"
                                    title={heartbeatCopy.timelineError}
                                >
                                    {errorMessage(
                                        timeline.error,
                                        heartbeatCopy.timelineError
                                    )}
                                </InlineAlert>
                            ) : (timeline.data?.items.length ?? 0) === 0 ? (
                                <p className="text-muted-foreground text-sm">
                                    {heartbeatCopy.timelineEmpty}
                                </p>
                            ) : (
                                <ul className="space-y-1 text-xs">
                                    {(timeline.data?.items ?? []).map(
                                        (event) => (
                                            <li
                                                key={event.id}
                                                className="flex items-center gap-2"
                                            >
                                                <StatusMark
                                                    tone={heartbeatEventKindTone(
                                                        event.kind
                                                    )}
                                                    word={heartbeatEventKindLabel(
                                                        event.kind
                                                    )}
                                                />
                                                <span>
                                                    {formatHeartbeatTimelineEvent(
                                                        event
                                                    )}
                                                </span>
                                            </li>
                                        )
                                    )}
                                </ul>
                            )}
                        </div>
                    </div>
                )}
            </Panel>
        </div>
    )
}
