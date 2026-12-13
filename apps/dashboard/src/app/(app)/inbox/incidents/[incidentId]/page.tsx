'use client'

import { RefreshCw } from 'lucide-react'
import { useParams } from 'next/navigation'
import { useState } from 'react'

import type { InboxIncidentVerification } from '@deployer/bff-contracts'
import {
    Breadcrumbs,
    Button,
    ConfirmDialog,
    DataTable,
    EmptyState,
    errorMessage,
    Field,
    FormSheet,
    InlineAlert,
    KeyValueList,
    Missing,
    MonoId,
    NotChecked,
    PageFrame,
    PageHeader,
    Panel,
    ReadError,
    rules,
    SkeletonCard,
    StatusMark,
    Textarea,
    Time,
    useFormState,
} from '@deployer/ui/dashboard'

import {
    useAcknowledgeIncident,
    useAddIncidentNote,
    useCloseIncident,
    useIncident,
    useVerifyIncident,
} from '@/domains/inbox/hooks'
import { AppLink } from '@/lib/nav/app-link'
import { Audit, Inbox, InboxIncidents, ServicesServiceId } from '@/routes'

import {
    entryKindWord,
    entryMark,
    incidentSeverityMark,
    incidentSourceWords,
    incidentStateMark,
} from '../../_components/inbox-model'
import { IncidentReportButton } from '../../_components/incident-report-button'
import { PostmortemPanel } from '../../_components/postmortems/postmortem-panel'
import {
    isForbiddenError,
    isMissingError,
} from '../_components/incident-errors'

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
        <div className="space-y-3 p-4">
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

export default function IncidentPage() {
    const params = useParams<{ incidentId: string }>()
    // The id contains `:` and `@`; the router hands it back percent-encoded.
    const incidentId = decodeURIComponent(params.incidentId)

    const query = useIncident(incidentId)
    const acknowledge = useAcknowledgeIncident()
    const addNote = useAddIncidentNote()
    const close = useCloseIncident()
    const verify = useVerifyIncident()

    const [noteOpen, setNoteOpen] = useState(false)
    const [closeOpen, setCloseOpen] = useState(false)
    const [closeReason, setCloseReason] = useState('')

    const noteForm = useFormState({
        initial: { body: '' },
        rules: {
            body: [
                rules.required('Enter a note'),
                rules.maxLength(
                    NOTE_MAX,
                    `Keep the note under ${String(NOTE_MAX)} characters`
                ),
            ],
        },
    })

    const data = query.data
    const retry = () => void query.refetch()
    const incident = data?.incident
    const unread = data ? incidentSourceWords(data.notChecked) : []
    const auditUnread = data?.notChecked.includes('audit') ?? false
    const verdict = verify.data ?? data?.verification ?? null
    const verdictWhen = verify.data
        ? 'Checked just now,'
        : 'Last recorded probe,'

    const crumbs = (
        <Breadcrumbs
            link={AppLink}
            items={[
                { label: 'Inbox', href: Inbox() },
                { label: 'Incidents', href: InboxIncidents() },
                { label: incident?.title ?? 'Incident' },
            ]}
        />
    )

    if (!data) {
        return (
            <PageFrame>
                <PageHeader title="Incident" breadcrumbs={crumbs} />
                {isForbiddenError(query.error) ? (
                    <InlineAlert
                        tone="danger"
                        title="You cannot read this incident"
                    >
                        Incidents are platform-wide, so they need an operations
                        role. Ask an administrator for access, or go back to the
                        inbox.
                    </InlineAlert>
                ) : isMissingError(query.error) ? (
                    <Missing
                        what="incident with this id"
                        hint="It was pruned, or the link was never a whole incident. The inbox lists what is retained."
                        action={{
                            label: 'Back to incidents',
                            href: InboxIncidents(),
                        }}
                    />
                ) : query.isError ? (
                    <div className="space-y-3">
                        <ReadError what="this incident" onRetry={retry} />
                        <InlineAlert tone="danger" title="What the API said">
                            {errorMessage(query.error)}
                        </InlineAlert>
                    </div>
                ) : (
                    <SkeletonCard lines={5} />
                )}
            </PageFrame>
        )
    }

    const open = data.incident.state === 'open'
    const ownerKnown = !auditUnread

    return (
        <PageFrame>
            <PageHeader
                title={data.incident.title}
                breadcrumbs={crumbs}
                meta={
                    <span className="flex flex-wrap items-center gap-3">
                        <StatusMark
                            {...incidentStateMark(data.incident.state)}
                        />
                        <StatusMark
                            {...incidentSeverityMark(data.incident.severity)}
                        />
                    </span>
                }
                actions={
                    <>
                        <Button
                            variant="secondary"
                            loading={query.isFetching}
                            onClick={retry}
                        >
                            <RefreshCw aria-hidden />
                            Refresh
                        </Button>
                        <Button
                            variant="secondary"
                            loading={acknowledge.pending}
                            onClick={() => {
                                acknowledge.mutate({ params: { incidentId } })
                            }}
                            disabled={!open}
                            title={
                                open
                                    ? undefined
                                    : 'This incident is closed; acknowledgement is only for live incidents.'
                            }
                        >
                            Acknowledge incident
                        </Button>
                        <Button
                            variant="secondary"
                            onClick={() => {
                                setNoteOpen(true)
                            }}
                        >
                            Add note
                        </Button>
                        <Button
                            variant="secondary"
                            loading={verify.pending}
                            onClick={() => {
                                verify.mutate({ params: { incidentId } })
                            }}
                        >
                            Verify recovery
                        </Button>
                        <IncidentReportButton />
                        {open ? (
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
                }
            />

            {unread.length > 0 ? (
                <NotChecked sources={unread} onRetry={retry}>
                    The history below is missing what these sources hold. That
                    is not the same as nothing having happened.
                </NotChecked>
            ) : null}

            <div className="grid items-start gap-6 xl:grid-cols-[minmax(0,1fr)_380px]">
                <div className="space-y-6">
                    <Panel
                        title="Timeline"
                        meta={`${String(data.timeline.length)} entries`}
                    >
                        <ol className="divide-border divide-y">
                            {data.timeline.map((entry, index) => (
                                <li
                                    key={`${entry.at}-${entry.kind}-${String(index)}`}
                                    className="space-y-1 px-4 py-3"
                                >
                                    <div className="flex flex-wrap items-center justify-between gap-2">
                                        <span className="flex flex-wrap items-center gap-3">
                                            <StatusMark
                                                {...entryMark(entry.tone)}
                                            />
                                            <span className="text-muted-foreground text-sm">
                                                {entryKindWord(entry.kind)}
                                            </span>
                                        </span>
                                        <span className="text-muted-foreground text-sm">
                                            <Time value={entry.at} />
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
                    </Panel>

                    <Panel title="Notification deliveries">
                        <DataTable
                            caption="Notification deliveries"
                            rows={data.deliveries}
                            getRowId={(row) => row.id}
                            maxHeight="none"
                            columns={[
                                {
                                    id: 'channel',
                                    header: 'Channel',
                                    primary: true,
                                    cell: (row) =>
                                        row.channelName ?? (
                                            <MonoId
                                                value={row.channelId}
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
                                                row.status === 'delivered'
                                                    ? 'live'
                                                    : row.status === 'failed'
                                                      ? 'fault'
                                                      : 'idle'
                                            }
                                            word={
                                                row.status === 'delivered'
                                                    ? 'Delivered'
                                                    : row.status === 'failed'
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
                                        <Time value={row.createdAt} />
                                    ),
                                },
                            ]}
                            notChecked={
                                data.notChecked.includes('deliveries') ? (
                                    <NotChecked
                                        sources={['notification deliveries']}
                                        onRetry={retry}
                                    />
                                ) : undefined
                            }
                            empty={
                                <EmptyState
                                    title="No delivery attempts recorded"
                                    hint="Attempts appear here when a notification channel is paged for this incident."
                                />
                            }
                            link={AppLink}
                        />
                    </Panel>
                </div>

                <div className="space-y-6">
                    <Panel title="Summary" padded>
                        <KeyValueList
                            items={[
                                {
                                    label: 'Opened',
                                    value: (
                                        <Time value={data.incident.openedAt} />
                                    ),
                                },
                                {
                                    label: 'Closed',
                                    value:
                                        data.incident.closedAt === null ? (
                                            'Still open'
                                        ) : (
                                            <Time
                                                value={data.incident.closedAt}
                                            />
                                        ),
                                },
                                {
                                    label: 'Acknowledged',
                                    value: !ownerKnown ? (
                                        'Not checked'
                                    ) : data.incident.acknowledgedAt ===
                                      null ? (
                                        'Not yet'
                                    ) : (
                                        <span className="flex flex-wrap items-center gap-2">
                                            <Time
                                                value={
                                                    data.incident.acknowledgedAt
                                                }
                                            />
                                            {data.incident.ownerId ===
                                            null ? null : (
                                                <MonoId
                                                    value={
                                                        data.incident.ownerId
                                                    }
                                                    short
                                                />
                                            )}
                                        </span>
                                    ),
                                },
                                {
                                    label: 'Notes',
                                    value:
                                        data.incident.noteCount === null
                                            ? 'Not checked'
                                            : String(data.incident.noteCount),
                                },
                                {
                                    label: 'Channels paged',
                                    value: String(data.incident.channelCount),
                                },
                                {
                                    label: 'Attempts',
                                    value: String(data.incident.notifyCount),
                                },
                                {
                                    label: 'Resource',
                                    value: data.incident.key,
                                    mono: true,
                                },
                                {
                                    label: 'Service',
                                    value:
                                        data.incident.serviceId === null ? (
                                            'Not a service incident'
                                        ) : (
                                            <AppLink
                                                href={ServicesServiceId({
                                                    serviceId:
                                                        data.incident.serviceId,
                                                })}
                                                className="hover:underline"
                                            >
                                                Open the service
                                            </AppLink>
                                        ),
                                },
                                {
                                    label: 'Platform audit',
                                    value: (
                                        <AppLink
                                            href={Audit(undefined, {
                                                q: incidentId,
                                            })}
                                            className="hover:underline"
                                        >
                                            Search this incident in the audit
                                            log
                                        </AppLink>
                                    ),
                                },
                            ]}
                        />
                    </Panel>

                    <PostmortemPanel
                        incidentId={incidentId}
                        summary={data.postmortem}
                        notChecked={data.notChecked.includes('postmortem')}
                    />

                    <Panel
                        title="Recovery"
                        description="Green needs both: every replica running and the recorded URL answering."
                    >
                        {verdict === null ? (
                            <EmptyState
                                title="No probe recorded yet"
                                hint="Verify recovery counts the running replicas and probes the service’s health URL now."
                                action={
                                    <Button
                                        loading={verify.pending}
                                        onClick={() => {
                                            verify.mutate({
                                                params: { incidentId },
                                            })
                                        }}
                                    >
                                        Verify recovery
                                    </Button>
                                }
                            />
                        ) : (
                            <Verdict verdict={verdict} when={verdictWhen} />
                        )}
                    </Panel>
                </div>
            </div>

            <FormSheet
                open={noteOpen}
                onOpenChange={(next) => {
                    if (!next) noteForm.reset()
                    setNoteOpen(next)
                }}
                title="Add a note"
                description="A note stays on the incident with your name and the time, so the next shift knows what you did."
                submitLabel="Add note"
                pending={addNote.pending}
                error={addNote.error ? errorMessage(addNote.error) : undefined}
                onSubmit={noteForm.submit((values) => {
                    addNote.mutate(
                        {
                            params: { incidentId },
                            body: { body: values.body.trim() },
                        },
                        {
                            onSuccess: () => {
                                noteForm.reset()
                                setNoteOpen(false)
                            },
                        }
                    )
                })}
            >
                <Field label="Note" error={noteForm.error('body')} required>
                    <Textarea {...noteForm.bind('body')} rows={6} />
                </Field>
            </FormSheet>

            <ConfirmDialog
                open={closeOpen}
                onOpenChange={(next) => {
                    if (!next) setCloseReason('')
                    setCloseOpen(next)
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
                        closeReason.length > REASON_MAX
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
        </PageFrame>
    )
}
