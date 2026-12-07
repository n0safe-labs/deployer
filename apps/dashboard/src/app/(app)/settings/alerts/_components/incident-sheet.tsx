'use client'

import { useState } from 'react'

import type { InboxIncidentVerification } from '@deployer/bff-contracts'
import {
    Button,
    ConfirmDialog,
    DataTable,
    EmptyState,
    errorMessage,
    Field,
    InlineAlert,
    KeyValueList,
    MonoId,
    NotChecked,
    Panel,
    ReadError,
    Sheet,
    SheetContent,
    SkeletonCard,
    StatusMark,
    Textarea,
    Time,
} from '@deployer/ui/dashboard'

import {
    useAcknowledgeIncident,
    useAddIncidentNote,
    useCloseIncident,
    useIncident,
    useVerifyIncident,
} from '@/domains/inbox/hooks'
import { AppLink } from '@/lib/app-link'

import {
    entryKindWord,
    entryMark,
    incidentSeverityMark,
    incidentSourceWords,
    incidentStateMark,
} from './incident-view'

const NOTE_MAX = 4000
const REASON_MAX = 500

/** The recovery verdict: both halves observed, or a plain reason it is not. */
function Verdict({
    verdict,
    when,
}: {
    verdict: InboxIncidentVerification
    when: string
}) {
    return (
        <div className="space-y-3">
            <div className="flex flex-wrap items-center gap-3">
                <StatusMark
                    tone={verdict.verified ? 'live' : 'fault'}
                    word={
                        verdict.verified
                            ? 'Recovery verified'
                            : 'Recovery not verified'
                    }
                />
                <span className="text-muted-foreground text-sm">
                    {when} <Time value={verdict.checkedAt} />
                </span>
            </div>
            {verdict.reason !== '' ? <p>{verdict.reason}</p> : null}
            <KeyValueList
                items={[
                    {
                        label: 'Replicas',
                        value:
                            verdict.replicas === null
                                ? 'Not checked'
                                : `${String(verdict.replicas.running)} of ${String(verdict.replicas.total)} running`,
                    },
                    {
                        label: 'Health URL',
                        value:
                            verdict.url === null
                                ? 'No URL was probed'
                                : verdict.url.ok
                                  ? `Answered ${verdict.url.statusCode === null ? 'with success' : String(verdict.url.statusCode)}`
                                  : (verdict.url.error ??
                                    'Did not answer with success'),
                    },
                    {
                        label: 'Probed address',
                        value: verdict.url?.url ?? null,
                        mono: true,
                    },
                ]}
            />
        </div>
    )
}

/**
 * One incident in full, beside the list it came from.
 *
 * The read composes evidence from six sources; `notChecked` names any that failed, so a missing
 * block reads as "not checked" rather than as a healthy nothing. The only actions here are the
 * real procedures: acknowledge, note, verify recovery and close.
 */
export function IncidentSheet({
    incidentId,
    onClose,
}: {
    incidentId: string
    onClose: () => void
}) {
    const query = useIncident(incidentId)
    const acknowledge = useAcknowledgeIncident()
    const addNote = useAddIncidentNote()
    const close = useCloseIncident()
    const verify = useVerifyIncident()

    const [note, setNote] = useState('')
    const [closeOpen, setCloseOpen] = useState(false)
    const [closeReason, setCloseReason] = useState('')

    const data = query.data
    const incident = data?.incident
    const unread = data ? incidentSourceWords(data.notChecked) : []
    const auditUnread = data?.notChecked.includes('audit') ?? false
    const verdict = verify.data ?? data?.verification ?? null
    const verdictWhen = verify.data
        ? 'Checked just now,'
        : 'Last recorded probe,'
    const noteTooLong = note.length > NOTE_MAX
    const reasonTooLong = closeReason.length > REASON_MAX
    const retry = () => void query.refetch()

    const reset = () => {
        setNote('')
        setCloseReason('')
    }

    return (
        <>
            <Sheet
                open
                onOpenChange={(open) => {
                    if (!open) {
                        reset()
                        onClose()
                    }
                }}
            >
                <SheetContent
                    title={incident?.title ?? 'Incident'}
                    description={
                        data === undefined ? (
                            'What happened, who is on it, and what the platform delivered.'
                        ) : (
                            <span className="flex flex-wrap items-center gap-3">
                                <StatusMark
                                    {...incidentStateMark(data.incident.state)}
                                />
                                <StatusMark
                                    {...incidentSeverityMark(
                                        data.incident.severity
                                    )}
                                />
                            </span>
                        )
                    }
                    size="xl"
                    footer={
                        data === undefined ? undefined : (
                            <>
                                {data.incident.state === 'open' ? (
                                    <Button
                                        variant="secondary"
                                        loading={acknowledge.pending}
                                        onClick={() => {
                                            acknowledge.mutate({
                                                params: { incidentId },
                                            })
                                        }}
                                    >
                                        Acknowledge
                                    </Button>
                                ) : null}
                                <Button
                                    variant="secondary"
                                    loading={verify.pending}
                                    onClick={() => {
                                        verify.mutate({
                                            params: { incidentId },
                                        })
                                    }}
                                >
                                    Verify recovery
                                </Button>
                                {data.incident.state === 'open' ? (
                                    <Button
                                        variant="danger"
                                        onClick={() => {
                                            setCloseOpen(true)
                                        }}
                                    >
                                        Close incident
                                    </Button>
                                ) : null}
                            </>
                        )
                    }
                >
                    {data === undefined ? (
                        query.isError ? (
                            <ReadError what="this incident" onRetry={retry} />
                        ) : (
                            <SkeletonCard lines={5} />
                        )
                    ) : (
                        <div className="space-y-4">
                            {unread.length > 0 ? (
                                <NotChecked sources={unread} onRetry={retry}>
                                    The history below is missing what these
                                    sources hold. That is not the same as
                                    nothing having happened.
                                </NotChecked>
                            ) : null}

                            <Panel title="Summary" padded>
                                <KeyValueList
                                    items={[
                                        {
                                            label: 'Opened',
                                            value: (
                                                <Time
                                                    value={
                                                        data.incident.openedAt
                                                    }
                                                />
                                            ),
                                        },
                                        {
                                            label: 'Closed',
                                            value:
                                                data.incident.closedAt ===
                                                null ? (
                                                    'Still open'
                                                ) : (
                                                    <Time
                                                        value={
                                                            data.incident
                                                                .closedAt
                                                        }
                                                    />
                                                ),
                                        },
                                        {
                                            label: 'Acknowledged',
                                            value: !auditUnread ? (
                                                data.incident.acknowledgedAt ===
                                                null ? (
                                                    'Not yet'
                                                ) : (
                                                    <span className="flex flex-wrap items-center gap-2">
                                                        <Time
                                                            value={
                                                                data.incident
                                                                    .acknowledgedAt
                                                            }
                                                        />
                                                        {data.incident
                                                            .ownerId ===
                                                        null ? null : (
                                                            <MonoId
                                                                value={
                                                                    data
                                                                        .incident
                                                                        .ownerId
                                                                }
                                                                short
                                                            />
                                                        )}
                                                    </span>
                                                )
                                            ) : (
                                                'Not checked'
                                            ),
                                        },
                                        {
                                            label: 'Notes',
                                            value:
                                                data.incident.noteCount === null
                                                    ? 'Not checked'
                                                    : String(
                                                          data.incident
                                                              .noteCount
                                                      ),
                                        },
                                        {
                                            label: 'Channels paged',
                                            value: String(
                                                data.incident.channelCount
                                            ),
                                        },
                                        {
                                            label: 'Delivery attempts',
                                            value: String(
                                                data.incident.notifyCount
                                            ),
                                        },
                                        {
                                            label: 'Resource',
                                            value: data.incident.key,
                                            mono: true,
                                        },
                                        {
                                            label: 'Resource type',
                                            value: data.incident.resourceType,
                                        },
                                    ]}
                                />
                            </Panel>

                            <Panel
                                title="Timeline"
                                meta={`${String(data.timeline.length)} entries`}
                            >
                                {data.timeline.length === 0 ? (
                                    <EmptyState
                                        title="No timeline entries"
                                        hint="The alert, nearby releases and rollbacks, notes and recovery checks appear here as they are recorded."
                                    />
                                ) : (
                                    <ol className="divide-border divide-y">
                                        {data.timeline.map((entry, index) => (
                                            <li
                                                key={`${entry.at}-${entry.kind}-${String(index)}`}
                                                className="space-y-1 px-4 py-3"
                                            >
                                                <div className="flex flex-wrap items-center justify-between gap-2">
                                                    <span className="flex flex-wrap items-center gap-3">
                                                        <StatusMark
                                                            {...entryMark(
                                                                entry.tone
                                                            )}
                                                        />
                                                        <span className="text-muted-foreground text-sm">
                                                            {entryKindWord(
                                                                entry.kind
                                                            )}
                                                        </span>
                                                    </span>
                                                    <span className="text-muted-foreground text-sm">
                                                        <Time
                                                            value={entry.at}
                                                        />
                                                    </span>
                                                </div>
                                                <p className="font-medium">
                                                    {entry.to === null ? (
                                                        entry.title
                                                    ) : (
                                                        <AppLink
                                                            href={entry.to}
                                                            className="hover:underline"
                                                        >
                                                            {entry.title}
                                                        </AppLink>
                                                    )}
                                                </p>
                                                {entry.detail !== null &&
                                                entry.detail !== '' ? (
                                                    <p className="text-muted-foreground text-sm whitespace-pre-wrap">
                                                        {entry.detail}
                                                    </p>
                                                ) : null}
                                            </li>
                                        ))}
                                    </ol>
                                )}
                            </Panel>

                            <Panel
                                title="Notification deliveries"
                                meta={
                                    data.notChecked.includes('deliveries')
                                        ? 'Not checked'
                                        : String(data.deliveries.length)
                                }
                            >
                                {data.notChecked.includes('deliveries') ? (
                                    <div className="p-4">
                                        <NotChecked
                                            sources={[
                                                'notification deliveries',
                                            ]}
                                            onRetry={retry}
                                        />
                                    </div>
                                ) : (
                                    <DataTable
                                        caption="Notification deliveries for this incident"
                                        rows={data.deliveries}
                                        getRowId={(row) => row.id}
                                        maxHeight="none"
                                        minWidth={480}
                                        columns={[
                                            {
                                                id: 'channel',
                                                header: 'Channel',
                                                primary: true,
                                                cell: (row) =>
                                                    row.channelName ?? (
                                                        <MonoId
                                                            value={
                                                                row.channelId
                                                            }
                                                            short
                                                        />
                                                    ),
                                            },
                                            {
                                                id: 'status',
                                                header: 'Result',
                                                cell: (row) => (
                                                    <StatusMark
                                                        tone={
                                                            row.status ===
                                                            'delivered'
                                                                ? 'live'
                                                                : row.status ===
                                                                    'failed'
                                                                  ? 'fault'
                                                                  : 'idle'
                                                        }
                                                        word={
                                                            row.status ===
                                                            'delivered'
                                                                ? 'Delivered'
                                                                : row.status ===
                                                                    'failed'
                                                                  ? 'Failed'
                                                                  : 'Suppressed'
                                                        }
                                                    />
                                                ),
                                            },
                                            {
                                                id: 'detail',
                                                header: 'Detail',
                                                hideBelow: 'md',
                                                cell: (row) =>
                                                    row.error ??
                                                    (row.statusCode === null
                                                        ? ''
                                                        : `HTTP ${String(row.statusCode)}`),
                                            },
                                            {
                                                id: 'at',
                                                header: 'Sent',
                                                align: 'end',
                                                cell: (row) => (
                                                    <Time
                                                        value={row.createdAt}
                                                    />
                                                ),
                                            },
                                        ]}
                                        empty={
                                            <EmptyState
                                                title="No delivery attempts recorded"
                                                hint="Attempts appear here when a notification channel is paged for this incident."
                                            />
                                        }
                                    />
                                )}
                            </Panel>

                            <Panel
                                title="Last recovery check"
                                description="The last recorded probe. Reading it never sends traffic."
                                padded
                            >
                                {verdict === null ? (
                                    <EmptyState
                                        title="No probe recorded yet"
                                        hint="Verify recovery counts the running replicas and probes the recorded URL now."
                                    />
                                ) : (
                                    <Verdict
                                        verdict={verdict}
                                        when={verdictWhen}
                                    />
                                )}
                            </Panel>

                            <Panel
                                title="Add a note"
                                description="A note stays on the incident with your name and the server time, so the next shift knows what you did."
                                padded
                            >
                                <div className="space-y-3">
                                    <Field
                                        label="Note"
                                        error={
                                            noteTooLong
                                                ? `Keep the note under ${String(NOTE_MAX)} characters`
                                                : undefined
                                        }
                                        required
                                    >
                                        <Textarea
                                            value={note}
                                            rows={5}
                                            onChange={(event) => {
                                                setNote(event.target.value)
                                            }}
                                        />
                                    </Field>
                                    {addNote.error ? (
                                        <InlineAlert
                                            tone="danger"
                                            title="The note was not saved"
                                        >
                                            {errorMessage(addNote.error)}
                                        </InlineAlert>
                                    ) : null}
                                    <div className="flex justify-end">
                                        <Button
                                            variant="primary"
                                            loading={addNote.pending}
                                            disabled={
                                                note.trim() === '' ||
                                                noteTooLong
                                            }
                                            onClick={() => {
                                                addNote.mutate(
                                                    {
                                                        params: { incidentId },
                                                        body: {
                                                            body: note.trim(),
                                                        },
                                                    },
                                                    {
                                                        onSuccess: () => {
                                                            setNote('')
                                                        },
                                                    }
                                                )
                                            }}
                                        >
                                            Add note
                                        </Button>
                                    </div>
                                </div>
                            </Panel>
                        </div>
                    )}
                </SheetContent>
            </Sheet>

            {data === undefined ? null : (
                <ConfirmDialog
                    open={closeOpen}
                    onOpenChange={(open) => {
                        if (!open) setCloseReason('')
                        setCloseOpen(open)
                    }}
                    title={`Close incident “${data.incident.title}”?`}
                    consequence="Notifications stop paging for this outage. A new outage on the same resource opens a new incident. Closing does not verify recovery."
                    confirmLabel="Close incident"
                    pending={close.pending}
                    onConfirm={async () => {
                        const reason = closeReason.trim()
                        await close.mutateAsync({
                            params: { incidentId },
                            body: reason === '' ? {} : { reason },
                        })
                        setCloseReason('')
                    }}
                >
                    <Field
                        label="Reason"
                        optional
                        hint="Recorded with the close."
                        error={
                            reasonTooLong
                                ? `Keep it under ${String(REASON_MAX)} characters`
                                : undefined
                        }
                    >
                        <Textarea
                            value={closeReason}
                            onChange={(event) => {
                                setCloseReason(event.target.value)
                            }}
                        />
                    </Field>
                </ConfirmDialog>
            )}
        </>
    )
}
