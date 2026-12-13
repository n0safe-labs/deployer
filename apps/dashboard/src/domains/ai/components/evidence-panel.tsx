'use client'

import { useEffect, useRef } from 'react'

import type { ReleaseDiagnosis, ReleasePhase } from '@deployer/bff-contracts'
import {
    Badge,
    DeploymentStatusMark,
    Duration,
    EmptyState,
    InlineAlert,
    KeyValueList,
    NotChecked,
    Panel,
    ReadError,
    SkeletonRows,
    StatusMark,
    Time,
} from '@deployer/ui/dashboard'

import { useIncident } from '@/domains/inbox/hooks'
import { useOnline } from '@/lib/offline/use-online'
import {
    useDiagnoseRelease,
    useRelease,
    useReleaseLogs,
} from '@/domains/releases/hooks'
import {
    diagnosisCount,
    diagnosisEvidenceSource,
    DIAGNOSIS_SEVERITY,
} from '@/domains/releases/models'

const PHASE_STATE: Record<
    ReleasePhase['state'],
    { tone: 'live' | 'motion' | 'fault' | 'idle'; word: string }
> = {
    done: { tone: 'live', word: 'Done' },
    running: { tone: 'motion', word: 'Running' },
    failed: { tone: 'fault', word: 'Failed' },
    cancelled: { tone: 'idle', word: 'Cancelled' },
    waiting: { tone: 'idle', word: 'Waiting' },
}

/**
 * The evidence the server grounds a suggestion in, shown on its own.
 *
 * This is the console's own record — the incident timeline and its last probe,
 * or the release phases, deterministic diagnosis and a bounded log window. None
 * of it comes from the model, and the suggestion panel beside it is never merged
 * into it.
 */
export function EvidencePanel({
    incidentId,
    releaseId,
}: {
    incidentId: string | null
    releaseId: string | null
}) {
    if (incidentId === null && releaseId === null) {
        return (
            <Panel title="Evidence" padded>
                <EmptyState
                    title="Choose a reference"
                    hint="Pick an incident or a deployment above. The evidence is read before a suggestion is requested, so the answer can be checked against the record."
                />
            </Panel>
        )
    }
    return (
        <div className="space-y-6">
            {incidentId === null ? null : (
                <IncidentEvidence incidentId={incidentId} />
            )}
            {releaseId === null ? null : (
                <ReleaseEvidence releaseId={releaseId} />
            )}
        </div>
    )
}

function IncidentEvidence({ incidentId }: { incidentId: string }) {
    const query = useIncident(incidentId)
    const data = query.data
    const retry = () => void query.refetch()

    return (
        <Panel
            title="Evidence — this incident"
            description="The recorded timeline, the last recovery probe and the notification deliveries. The model sees a sanitized copy of these facts; this panel is the console's own record."
            padded
        >
            {query.isPending ? (
                <SkeletonRows rows={5} />
            ) : query.isError && data === undefined ? (
                <ReadError what="this incident" onRetry={retry} />
            ) : data === undefined ? null : (
                <div className="space-y-5">
                    <KeyValueList
                        items={[
                            {
                                label: 'Incident',
                                value: data.incident.title,
                            },
                            {
                                label: 'State',
                                value: (
                                    <StatusMark
                                        tone={
                                            data.incident.state === 'resolved'
                                                ? 'live'
                                                : 'fault'
                                        }
                                        word={
                                            data.incident.state === 'resolved'
                                                ? 'Resolved'
                                                : 'Open'
                                        }
                                    />
                                ),
                            },
                            {
                                label: 'Severity',
                                value: data.incident.severity,
                            },
                            {
                                label: 'Opened',
                                value: <Time value={data.incident.openedAt} />,
                            },
                            {
                                label: 'Acknowledged',
                                value:
                                    data.incident.acknowledgedAt === null ? (
                                        'Not acknowledged'
                                    ) : (
                                        <Time
                                            value={data.incident.acknowledgedAt}
                                        />
                                    ),
                            },
                        ]}
                    />

                    {data.notChecked.length > 0 ? (
                        <NotChecked sources={data.notChecked} onRetry={retry} />
                    ) : null}

                    <div className="space-y-2">
                        <h3 className="font-display text-lg font-semibold">
                            Timeline
                        </h3>
                        {data.timeline.length === 0 ? (
                            <p className="text-muted-foreground text-sm">
                                No timeline entry was recorded.
                            </p>
                        ) : (
                            <ol className="divide-border divide-y">
                                {data.timeline.slice(-20).map((entry) => (
                                    <li
                                        key={`${entry.at}:${entry.kind}:${entry.title}`}
                                        className="space-y-1 py-2 first:pt-0 last:pb-0"
                                    >
                                        <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                                            <Badge>{entry.kind}</Badge>
                                            <span className="font-medium">
                                                {entry.title}
                                            </span>
                                            <Time
                                                value={entry.at}
                                                className="text-muted-foreground"
                                            />
                                        </div>
                                        {entry.detail === null ? null : (
                                            <p className="text-muted-foreground font-mono text-xs break-words">
                                                {entry.detail}
                                            </p>
                                        )}
                                    </li>
                                ))}
                            </ol>
                        )}
                    </div>

                    <div className="space-y-2">
                        <h3 className="font-display text-lg font-semibold">
                            Last recovery probe
                        </h3>
                        {data.verification === null ? (
                            <p className="text-muted-foreground text-sm">
                                No recovery probe was recorded.
                            </p>
                        ) : (
                            <div className="space-y-2">
                                <div className="flex flex-wrap items-center gap-3">
                                    <StatusMark
                                        tone={
                                            data.verification.verified
                                                ? 'live'
                                                : 'fault'
                                        }
                                        word={
                                            data.verification.verified
                                                ? 'Recovery verified'
                                                : 'Recovery not verified'
                                        }
                                    />
                                    <Time
                                        value={data.verification.checkedAt}
                                        className="text-muted-foreground"
                                    />
                                </div>
                                {data.verification.reason === '' ? null : (
                                    <p className="text-sm">
                                        {data.verification.reason}
                                    </p>
                                )}
                                <p className="text-muted-foreground text-sm">
                                    Replicas:{' '}
                                    {data.verification.replicas === null
                                        ? 'not checked'
                                        : `${String(data.verification.replicas.running)} of ${String(data.verification.replicas.total)} running`}
                                    . URL:{' '}
                                    {data.verification.url === null
                                        ? 'not probed'
                                        : data.verification.url.ok
                                          ? 'answered with success'
                                          : (data.verification.url.error ??
                                            'did not answer with success')}
                                </p>
                            </div>
                        )}
                    </div>

                    <div className="space-y-2">
                        <h3 className="font-display text-lg font-semibold">
                            Notification deliveries
                        </h3>
                        {data.deliveries.length === 0 ? (
                            <p className="text-muted-foreground text-sm">
                                No delivery attempt was recorded.
                            </p>
                        ) : (
                            <ul className="divide-border divide-y">
                                {data.deliveries
                                    .slice(0, 10)
                                    .map((delivery) => (
                                        <li
                                            key={delivery.id}
                                            className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2 text-sm first:pt-0 last:pb-0"
                                        >
                                            <span className="font-medium">
                                                {delivery.channelName ??
                                                    'A channel'}
                                            </span>
                                            <Badge>{delivery.status}</Badge>
                                            <Time
                                                value={delivery.createdAt}
                                                className="text-muted-foreground"
                                            />
                                            {delivery.error === null ? null : (
                                                <span className="text-muted-foreground w-full font-mono text-xs break-words">
                                                    {delivery.error}
                                                </span>
                                            )}
                                        </li>
                                    ))}
                            </ul>
                        )}
                    </div>
                </div>
            )}
        </Panel>
    )
}

function ReleaseEvidence({ releaseId }: { releaseId: string }) {
    const online = useOnline()
    const query = useRelease(releaseId)
    const logs = useReleaseLogs(releaseId, {}, true)
    const diagnose = useDiagnoseRelease()
    const release = query.data
    const retry = () => void query.refetch()
    const lastDiagnosed = useRef<string | null>(null)
    const diagnoseMutate = diagnose.mutate

    useEffect(() => {
        // Diagnosis is a mutation (POST). Offline it is not run and not
        // queued: the panel says so in words below, and the effect re-runs
        // when the tab is back online.
        if (!online) return
        if (release === undefined || release.status !== 'failed') return
        const key = `${release.id}:${release.finishedAt ?? release.status}`
        if (lastDiagnosed.current === key) return
        lastDiagnosed.current = key
        diagnoseMutate({ params: { id: release.id } })
    }, [diagnoseMutate, online, release])

    const diagnosis: ReleaseDiagnosis | undefined =
        diagnose.data?.releaseId === releaseId ? diagnose.data : undefined
    const lines = logs.data?.lines.slice(-25) ?? []

    return (
        <Panel
            title="Evidence — this deployment"
            description="Phases, the deterministic failure diagnosis and a bounded log window. Nothing here retries or rolls back; the model only reads a sanitized copy."
            padded
        >
            {query.isPending ? (
                <SkeletonRows rows={5} />
            ) : query.isError && release === undefined ? (
                <ReadError what="this deployment" onRetry={retry} />
            ) : release === undefined ? null : (
                <div className="space-y-5">
                    <KeyValueList
                        items={[
                            {
                                label: 'Deployment',
                                value: `${release.serviceName ?? release.name} in ${release.environment}`,
                            },
                            {
                                label: 'State',
                                value: (
                                    <DeploymentStatusMark
                                        status={release.status}
                                    />
                                ),
                            },
                            {
                                label: 'Started',
                                value: <Time value={release.createdAt} />,
                            },
                            {
                                label: 'Finished',
                                value:
                                    release.finishedAt === null ? null : (
                                        <Time value={release.finishedAt} />
                                    ),
                            },
                            {
                                label: 'Recorded error',
                                value: release.errorMessage,
                                hidden: release.errorMessage === null,
                            },
                        ]}
                    />

                    {release.status === 'failed' &&
                    release.errorMessage !== null ? (
                        <InlineAlert
                            tone="danger"
                            title="This deployment failed"
                        >
                            {release.errorMessage}
                        </InlineAlert>
                    ) : null}

                    <div className="space-y-2">
                        <h3 className="font-display text-lg font-semibold">
                            Phases
                        </h3>
                        {release.phases.length === 0 ? (
                            <p className="text-muted-foreground text-sm">
                                No phase was recorded.
                            </p>
                        ) : (
                            <ol className="divide-border divide-y">
                                {release.phases.map((phase) => {
                                    const mark = PHASE_STATE[phase.state]
                                    return (
                                        <li
                                            key={phase.id}
                                            className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2 first:pt-0 last:pb-0"
                                        >
                                            <StatusMark
                                                tone={mark.tone}
                                                word={mark.word}
                                            />
                                            <span className="font-medium">
                                                {phase.label}
                                            </span>
                                            {phase.durationMs ===
                                            null ? null : (
                                                <Duration
                                                    ms={phase.durationMs}
                                                    className="text-muted-foreground"
                                                />
                                            )}
                                            {phase.detail === null ? null : (
                                                <span className="text-muted-foreground w-full font-mono text-xs break-words">
                                                    {phase.detail}
                                                </span>
                                            )}
                                        </li>
                                    )
                                })}
                            </ol>
                        )}
                    </div>

                    {release.status === 'failed' ? (
                        <div className="space-y-2">
                            <div className="flex flex-wrap items-baseline justify-between gap-2">
                                <h3 className="font-display text-lg font-semibold">
                                    Failure diagnosis
                                </h3>
                                <span className="text-muted-foreground text-sm">
                                    {diagnosis !== undefined
                                        ? diagnosisCount(diagnosis.findings)
                                        : online
                                          ? 'Checking the recorded evidence'
                                          : 'Not checked while offline'}
                                </span>
                            </div>
                            {!online && diagnosis === undefined ? (
                                <InlineAlert
                                    tone="warn"
                                    title="Offline — diagnosis not run"
                                >
                                    The diagnosis is a request and is refused
                                    offline with{' '}
                                    <code className="font-mono">
                                        offline_read_only
                                    </code>
                                    ; nothing is queued. The phases and log
                                    lines above are the cached record.
                                </InlineAlert>
                            ) : diagnose.isPending ? (
                                <SkeletonRows rows={3} />
                            ) : diagnose.isError ? (
                                <ReadError
                                    what="the failure diagnosis"
                                    onRetry={() => {
                                        diagnoseMutate({
                                            params: { id: release.id },
                                        })
                                    }}
                                />
                            ) : diagnosis === undefined ? null : (
                                <div className="space-y-3">
                                    {diagnosis.findings.length === 0 ? (
                                        <p className="text-muted-foreground text-sm">
                                            {diagnosis.note ??
                                                'The recorded evidence does not support a specific cause.'}
                                        </p>
                                    ) : (
                                        <ol className="divide-border divide-y">
                                            {diagnosis.findings.map(
                                                (finding) => {
                                                    const severity =
                                                        DIAGNOSIS_SEVERITY[
                                                            finding.severity
                                                        ]
                                                    return (
                                                        <li
                                                            key={finding.code}
                                                            className="space-y-1 py-3 first:pt-0 last:pb-0"
                                                        >
                                                            <div className="flex flex-wrap items-center gap-2">
                                                                <StatusMark
                                                                    tone={
                                                                        severity.tone
                                                                    }
                                                                    word={
                                                                        severity.word
                                                                    }
                                                                />
                                                                <span className="font-medium">
                                                                    {
                                                                        finding.title
                                                                    }
                                                                </span>
                                                            </div>
                                                            <p className="text-sm">
                                                                {finding.cause}
                                                            </p>
                                                            {finding.evidence.map(
                                                                (
                                                                    evidence,
                                                                    index
                                                                ) => (
                                                                    <p
                                                                        key={`${finding.code}:${String(index)}`}
                                                                        className="text-muted-foreground font-mono text-xs break-words"
                                                                    >
                                                                        {diagnosisEvidenceSource(
                                                                            evidence
                                                                        )}
                                                                        :{' '}
                                                                        {
                                                                            evidence.text
                                                                        }
                                                                    </p>
                                                                )
                                                            )}
                                                        </li>
                                                    )
                                                }
                                            )}
                                        </ol>
                                    )}
                                    <p className="text-muted-foreground text-sm">
                                        Inspected{' '}
                                        {String(diagnosis.scannedLines)} recent
                                        log line
                                        {diagnosis.scannedLines === 1
                                            ? ''
                                            : 's'}
                                        . Diagnosis is advice: no retry or
                                        rollback was started.
                                    </p>
                                </div>
                            )}
                        </div>
                    ) : null}

                    <div className="space-y-2">
                        <h3 className="font-display text-lg font-semibold">
                            Selected log lines
                        </h3>
                        {logs.isPending ? (
                            <SkeletonRows rows={3} />
                        ) : logs.isError ? (
                            <ReadError
                                what="this deployment's log"
                                onRetry={() => void logs.refetch()}
                            />
                        ) : lines.length === 0 ? (
                            <p className="text-muted-foreground text-sm">
                                No log line was recorded in the read window.
                            </p>
                        ) : (
                            <ol className="bg-muted/40 max-h-80 space-y-1 overflow-auto rounded-lg p-3 font-mono text-xs">
                                {lines.map((line) => (
                                    <li
                                        key={line.id}
                                        className="flex gap-2 break-words"
                                    >
                                        <span className="text-muted-foreground shrink-0">
                                            {line.at.slice(11, 19)}
                                        </span>
                                        <span className="shrink-0 uppercase">
                                            {line.level}
                                        </span>
                                        <span>{line.text}</span>
                                    </li>
                                ))}
                            </ol>
                        )}
                        <p className="text-muted-foreground text-sm">
                            The newest 25 lines of the recorded read window.
                            Secrets are removed before any text reaches the
                            model.
                        </p>
                    </div>
                </div>
            )}
        </Panel>
    )
}
