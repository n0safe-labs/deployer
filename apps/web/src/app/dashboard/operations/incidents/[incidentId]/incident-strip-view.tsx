'use client'

import { ChevronDown, Download } from 'lucide-react'
import Link from 'next/link'
import { useState, type ReactNode } from 'react'
import { toast } from 'sonner'

import { Badge } from '@n0safe-labs/ui/components/shadcn/badge'
import { Button } from '@n0safe-labs/ui/components/shadcn/button'
import {
    DropdownMenu,
    DropdownMenuContent,
    DropdownMenuItem,
    DropdownMenuLabel,
    DropdownMenuSeparator,
    DropdownMenuTrigger,
} from '@n0safe-labs/ui/components/shadcn/dropdown-menu'
import { Textarea } from '@n0safe-labs/ui/components/shadcn/textarea'

import type { IncidentVerification } from '@deployer/bff-contracts'

import { EmptyState } from '@/components/dashboard/EmptyState'
import { PageFrame } from '@/components/dashboard/PageFrame'
import { PageError, PartialBanner } from '@/components/dashboard/PageStates'
import { Time } from '@/components/dashboard/relative-time'
import { Status } from '@/components/dashboard/status/Status'
import { DecisionDialog } from '@/components/forms/decision-dialog'
import { Form } from '@/components/forms/form'
import { FormField } from '@/components/forms/form-field'
import { downloadText } from '@/lib/export'
import { formatDuration } from '@/lib/format/time'
import { getErrorMessage, isDomainError } from '@/lib/orpc/typed-errors'
import {
    AuthDashboardOperationsAudit,
    AuthDashboardOperationsIncidentsIncidentId,
} from '@/routes'
import { useParams } from '@/routes/hooks'

import {
    useAcknowledgeIncident,
    useCloseIncident,
    useIncident,
    useNoteIncident,
    useVerifyIncident,
} from './_api'
import { DeliveryTable } from './_components/delivery-table'
import { IncidentTimeline } from './_components/incident-timeline'
import { RecoveryBlock } from './_components/recovery-block'
import {
    causalRunId,
    decodeIncidentId,
    incidentDurationMs,
    INCIDENT_REFRESH_MS,
    postmortemDocuments,
    SEVERITY_LABEL,
    type IncidentDetail,
} from './_utils/strip'

const QUEUE_HREF = '/dashboard/operations'

/**
 * One incident (`35 §2`): a durable header, the correlated timeline, the notes,
 * the recovery check and the postmortem export.
 *
 * The list is the inbox filtered, not a second queue (`REWORK §4.1`); this route
 * is the record that must survive a shift. Every timestamp and every tone comes
 * from the server read — nothing on this page is inferred from a deployment
 * status, which is why "recovered" can only appear after a passing check.
 */
export function IncidentStripView() {
    const params = useParams(AuthDashboardOperationsIncidentsIncidentId)
    const incidentId = decodeIncidentId(params.incidentId)
    const query = useIncident(incidentId)

    if (query.isPending) {
        return (
            <PageFrame
                template="detail"
                eyebrow="Operations"
                title="Incident"
                shape="detail"
            />
        )
    }

    if (query.isError) {
        const notFound = isDomainError(query.error, 'NOT_FOUND')
        const denied =
            isDomainError(query.error, 'FORBIDDEN') ||
            isDomainError(query.error, 'UNAUTHORIZED')
        return (
            <PageFrame
                template="detail"
                eyebrow="Operations"
                title={notFound ? 'Incident not found' : 'Incident'}
            >
                {denied ? (
                    <EmptyState
                        title="Incident records are limited"
                        reason="Reading an incident needs the platform operations role — the campaign rows are platform-wide, so no project membership narrows them."
                        action={{ label: 'Back to the queue', href: QUEUE_HREF }}
                    />
                ) : (
                    <PageError
                        title={
                            notFound
                                ? 'This incident no longer exists'
                                : 'Could not read this incident'
                        }
                        message={
                            notFound
                                ? `No campaign rows match ${incidentId}. It may be older than the retention window.`
                                : getErrorMessage(query.error)
                        }
                        onRetry={() => {
                            void query.refetch()
                        }}
                        secondaryAction={
                            <Button variant="outline" size="sm" asChild>
                                <Link href={QUEUE_HREF}>Back to the queue</Link>
                            </Button>
                        }
                    />
                )}
            </PageFrame>
        )
    }

    return <IncidentStrip detail={query.data} incidentId={incidentId} onReload={() => void query.refetch()} />
}

function IncidentStrip({
    detail,
    incidentId,
    onReload,
}: {
    detail: IncidentDetail
    incidentId: string
    onReload: () => void
}) {
    const { incident, timeline, deliveries, verification, sections } = detail
    const ack = useAcknowledgeIncident(incidentId)
    const note = useNoteIncident(incidentId)
    const close = useCloseIncident(incidentId)
    const verify = useVerifyIncident(incidentId)

    const [body, setBody] = useState('')
    const [closing, setClosing] = useState(false)
    const [live, setLive] = useState<IncidentVerification | null>(null)

    const failed = sections.filter((section) => !section.ok)
    const open = incident.state === 'open'
    const duration = incidentDurationMs(incident)
    // The alert entry's `href` is this record's own URL and its title repeats the
    // resource id; the header already carries the resolved title. Linking a page to
    // itself is not a destination. The export keeps the server values.
    const entries = timeline.map((entry) =>
        entry.kind === 'alert'
            ? { ...entry, title: incident.title, href: null }
            : entry
    )
    const causal = causalRunId(entries)

    const submitNote = () => {
        const text = body.trim()
        if (text === '') return
        note.mutate(
            { params: { incidentId }, body: { body: text } },
            {
                onSuccess: () => {
                    setBody('')
                    toast.success('Note added')
                },
                onError: (error) => {
                    toast.error(getErrorMessage(error))
                },
            }
        )
    }

    const acknowledge = () => {
        ack.mutate(
            { params: { incidentId }, body: incident },
            {
                onSuccess: () => {
                    toast.success('Acknowledged')
                },
                onError: (error) => {
                    toast.error(getErrorMessage(error))
                },
            }
        )
    }

    const runCheck = () => {
        verify.mutate(
            { params: { incidentId }, body: incident },
            {
                onSuccess: (result) => {
                    setLive(result)
                    if (result.verified) {
                        toast.success('Recovery verified')
                    } else {
                        toast.warning(result.reason)
                    }
                },
                onError: (error) => {
                    toast.error(getErrorMessage(error))
                },
            }
        )
    }

    /**
     * A client-side projection of the same read. The button states the count in
     * its menu label, so the file's size is known before the click (35 §3).
     */
    const download = (kind: 'markdown' | 'csv') => {
        const documents = postmortemDocuments(detail, new Date())
        if (kind === 'markdown') {
            downloadText(
                documents.markdown,
                documents.markdownFilename,
                'text/markdown;charset=utf-8'
            )
            return
        }
        downloadText(
            documents.csv,
            documents.csvFilename,
            'text/csv;charset=utf-8'
        )
    }

    return (
        <PageFrame
            template="detail"
            eyebrow="Operations"
            title={incident.title}
            chips={[
                <Status
                    key="state"
                    model="incident"
                    value={incident.state}
                />,
                <Badge
                    key="severity"
                    variant={
                        incident.severity === 'blocking'
                            ? 'destructive'
                            : 'warning'
                    }
                >
                    {SEVERITY_LABEL[incident.severity]}
                </Badge>,
            ]}
            description={
                <>
                    Opened <Time iso={incident.openedAt} />
                    {duration === null ? null : (
                        <> · resolved in {formatDuration(duration)}</>
                    )}
                    {' · '}
                    {incident.channelCount === 1
                        ? '1 channel'
                        : `${String(incident.channelCount)} channels`}
                    ,{' '}
                    {incident.notifyCount === 1
                        ? '1 notification'
                        : `${String(incident.notifyCount)} notifications`}{' '}
                    · {incident.noteCount === 1 ? '1 note' : `${String(incident.noteCount)} notes`}
                </>
            }
            actions={
                <>
                    {open && incident.acknowledgedAt === null ? (
                        <Button
                            variant="outline"
                            onClick={acknowledge}
                            loading={ack.isPending}
                        >
                            Acknowledge
                        </Button>
                    ) : null}
                    <DropdownMenu>
                        <DropdownMenuTrigger asChild>
                            <Button variant="outline">
                                <Download className="mr-1.5 size-4" aria-hidden />
                                Export
                                <ChevronDown
                                    className="ml-1.5 size-4"
                                    aria-hidden
                                />
                            </Button>
                        </DropdownMenuTrigger>
                        <DropdownMenuContent align="end" className="w-64">
                            <DropdownMenuLabel>
                                Postmortem and timeline
                            </DropdownMenuLabel>
                            <DropdownMenuItem
                                onSelect={() => {
                                    download('markdown')
                                }}
                            >
                                Postmortem (.md)
                            </DropdownMenuItem>
                            <DropdownMenuItem
                                onSelect={() => {
                                    download('csv')
                                }}
                            >
                                Timeline (.csv, {timeline.length}{' '}
                                {timeline.length === 1 ? 'entry' : 'entries'})
                            </DropdownMenuItem>
                            <DropdownMenuSeparator />
                            <DropdownMenuLabel className="text-muted-foreground text-xs font-normal">
                                Both are projections of this page; the CSV header
                                names the incident and the row count.
                            </DropdownMenuLabel>
                        </DropdownMenuContent>
                    </DropdownMenu>
                    {open ? (
                        <Button
                            variant="outline"
                            onClick={() => {
                                setClosing(true)
                            }}
                        >
                            Close incident
                        </Button>
                    ) : null}
                </>
            }
        >
            <div className="grid gap-8 lg:grid-cols-[minmax(0,1fr)_16rem]">
                <div className="space-y-8">
                    {failed.length === 0 ? null : (
                        <PartialBanner
                            message="Some sources did not answer, so this strip is incomplete."
                            sources={failed.map((section) => section.name)}
                            onRetry={onReload}
                            retryLabel="Reload"
                        />
                    )}

                    <section
                        aria-labelledby="incident-timeline-heading"
                        className="space-y-3"
                    >
                        <h2
                            id="incident-timeline-heading"
                            className="text-sm font-medium"
                        >
                            Timeline
                        </h2>
                        {open ? (
                            <p className="text-muted-foreground text-xs">
                                Live: this record is re-read every{' '}
                                {String(INCIDENT_REFRESH_MS / 1000)} s while it
                                is open, so a recovery appears without a reload.
                            </p>
                        ) : null}
                        <IncidentTimeline
                            entries={entries}
                            causalRunId={causal}
                        />

                        <Form
                            onSubmit={submitNote}
                            pending={note.isPending}
                            className="space-y-2 pt-2"
                        >
                            <FormField
                                label="Add a note"
                                hint="What you tried, or ruled out. Stored with your name and the server time, and included in the postmortem."
                            >
                                <Textarea
                                    rows={3}
                                    value={body}
                                    placeholder="Restarted the api replica; 500s stopped at 14:22."
                                    onChange={(event) => {
                                        setBody(event.target.value)
                                    }}
                                />
                            </FormField>
                            <Button
                                type="submit"
                                size="sm"
                                disabled={
                                    note.isPending || body.trim() === ''
                                }
                                loading={note.isPending}
                            >
                                Add note
                            </Button>
                        </Form>
                    </section>

                    <RecoveryBlock
                        state={incident.state}
                        last={verification}
                        live={live}
                        verifying={verify.isPending}
                        onVerify={runCheck}
                    />

                    <section
                        aria-labelledby="incident-delivery-heading"
                        className="space-y-2"
                    >
                        <h2
                            id="incident-delivery-heading"
                            className="text-sm font-medium"
                        >
                            Delivery
                        </h2>
                        <p className="text-muted-foreground text-sm">
                            What the dispatcher attempted for this campaign,
                            verbatim.
                        </p>
                        <DeliveryTable deliveries={deliveries} />
                    </section>
                </div>

                <aside className="space-y-4">
                    <h2 className="text-sm font-medium">Facts</h2>
                    <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1.5 text-sm">
                        <Fact label="Resource">
                            <span className="font-mono break-all text-xs">
                                {incident.resourceId ?? incident.key}
                            </span>
                        </Fact>
                        <Fact label="Service">
                            <span className="font-mono break-all text-xs">
                                {incident.serviceId ?? '—'}
                            </span>
                        </Fact>
                        <Fact label="Opened">
                            <Time
                                iso={incident.openedAt}
                                className="font-mono text-xs tabular-nums"
                            />
                        </Fact>
                        <Fact label="Closed">
                            {incident.closedAt === null ? (
                                '—'
                            ) : (
                                <Time
                                    iso={incident.closedAt}
                                    className="font-mono text-xs tabular-nums"
                                />
                            )}
                        </Fact>
                        <Fact label="Duration">
                            {duration === null
                                ? 'still open'
                                : formatDuration(duration)}
                        </Fact>
                        <Fact label="Owner">
                            {incident.ownerId === null ? (
                                'Unacknowledged'
                            ) : (
                                <span className="font-mono text-xs">
                                    {incident.ownerId.slice(0, 8)}
                                </span>
                            )}
                        </Fact>
                        <Fact label="Acknowledged">
                            {incident.acknowledgedAt === null ? (
                                '—'
                            ) : (
                                <Time
                                    iso={incident.acknowledgedAt}
                                    className="font-mono text-xs tabular-nums"
                                />
                            )}
                        </Fact>
                        <Fact label="Notes">
                            <span className="tabular-nums">
                                {incident.noteCount}
                            </span>
                        </Fact>
                        <Fact label="Key">
                            <span className="font-mono break-all text-xs">
                                {incident.key}
                            </span>
                        </Fact>
                    </dl>
                    <p className="text-muted-foreground text-xs leading-relaxed">
                        One owner per fact: this strip owns state, severity,
                        owner and notes; each run link owns the run; the audit
                        trail owns the immutable record.
                    </p>
                    <AuthDashboardOperationsAudit.Link
                        search={{ targetId: incidentId }}
                        className="block text-sm underline underline-offset-4"
                    >
                        Audit rows for this incident
                    </AuthDashboardOperationsAudit.Link>
                    <Link
                        href={QUEUE_HREF}
                        className="text-sm underline underline-offset-4"
                    >
                        Back to the queue
                    </Link>
                </aside>
            </div>

            {closing ? (
                <DecisionDialog
                    open
                    level="consequence"
                    onOpenChange={setClosing}
                    title="Close this incident"
                    objectName={incident.title}
                    confirmLabel="Close incident"
                    consequence="closing resolves the notification campaign, so paging stops for this outage. The timeline and its notes stay."
                    pending={close.isPending}
                    onConfirm={async () => {
                        try {
                            await close.mutateAsync({
                                params: { incidentId },
                                body: {},
                            })
                            setClosing(false)
                            toast.success('Incident closed')
                        } catch (error) {
                            toast.error(getErrorMessage(error))
                        }
                    }}
                />
            ) : null}
        </PageFrame>
    )
}

function Fact({
    label,
    children,
}: {
    label: string
    children: ReactNode
}) {
    return (
        <>
            <dt className="text-muted-foreground">{label}</dt>
            <dd className="min-w-0">{children}</dd>
        </>
    )
}
