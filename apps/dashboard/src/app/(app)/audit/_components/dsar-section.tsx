'use client'

import { Download } from 'lucide-react'
import { useState } from 'react'

import type { DsarExportPlan, DsarRequest } from '@deployer/bff-contracts'
import {
    Badge,
    Button,
    CodeBlock,
    ConfirmDialog,
    DataTable,
    EmptyState,
    Field,
    InlineAlert,
    Panel,
    ReadError,
    Select,
    Sheet,
    SheetClose,
    SheetContent,
    StatusMark,
    TextInput,
    Time,
} from '@deployer/ui/dashboard'

import {
    useDsarErasure,
    useDsarExport,
    useDsarRequests,
    useGetDsar,
} from '@/domains/platform-audit/hooks'
import type { DsarListFilters } from '@/domains/platform-audit/hooks'
import { dsarStatusTone } from '@/domains/platform-audit/model'

function downloadDsar(request: DsarRequest): void {
    if (request.artifact === null) return
    const blob = new Blob([JSON.stringify(request.artifact, null, 2)], {
        type: 'application/json',
    })
    const url = URL.createObjectURL(blob)
    const link = document.createElement('a')
    link.href = url
    link.download = `dsar-${request.kind}-${request.id}.json`
    link.click()
    URL.revokeObjectURL(url)
}

/**
 * Data-subject access requests: export, erasure and their recorded decisions.
 *
 * The erasure dialog states what is retained and why BEFORE the confirmation. A
 * DSAR screen that only asks "are you sure?" hides the legal-basis decision the
 * DPO is actually making.
 */
export function DsarSection() {
    const [filters, setFilters] = useState<DsarListFilters>({})
    const requests = useDsarRequests(filters)
    const [selected, setSelected] = useState<string | null>(null)
    const detail = useGetDsar(selected)
    const [exporting, setExporting] = useState(false)
    const [erasing, setErasing] = useState(false)

    const rows = requests.data?.pages.flatMap((page) => page.items) ?? []

    return (
        <div className="space-y-4">
            <Panel
                title="DSAR"
                description="Subject export and erasure requests. An unavailable source makes an export incomplete; it is never silently omitted."
                actions={
                    <div className="flex flex-wrap items-end gap-2">
                        <Field label="Kind">
                            <Select
                                className="w-36"
                                value={filters.kind ?? 'all'}
                                onValueChange={(value) => {
                                    setFilters((current) => {
                                        const next = { ...current }
                                        if (value === 'all') delete next.kind
                                        else
                                            next.kind = value as
                                                'export' | 'erasure'
                                        return next
                                    })
                                }}
                                options={[
                                    { value: 'all', label: 'All kinds' },
                                    { value: 'export', label: 'Export' },
                                    { value: 'erasure', label: 'Erasure' },
                                ]}
                            />
                        </Field>
                        <Field label="Status">
                            <Select
                                className="w-36"
                                value={filters.status ?? 'all'}
                                onValueChange={(value) => {
                                    setFilters((current) => {
                                        const next = { ...current }
                                        if (value === 'all') delete next.status
                                        else
                                            next.status = value as
                                                | 'completed'
                                                | 'refused'
                                                | 'failed'
                                        return next
                                    })
                                }}
                                options={[
                                    { value: 'all', label: 'All statuses' },
                                    { value: 'completed', label: 'Completed' },
                                    { value: 'refused', label: 'Refused' },
                                    { value: 'failed', label: 'Failed' },
                                ]}
                            />
                        </Field>
                        <Button
                            variant="secondary"
                            onClick={() => {
                                setExporting(true)
                            }}
                        >
                            Export subject
                        </Button>
                        <Button
                            variant="secondary"
                            onClick={() => {
                                setErasing(true)
                            }}
                        >
                            Request erasure
                        </Button>
                    </div>
                }
            >
                {requests.isError ? (
                    <div className="p-4">
                        <ReadError
                            what="the DSAR requests"
                            onRetry={() => void requests.refetch()}
                        />
                    </div>
                ) : (
                    <DataTable
                        caption="DSAR requests"
                        rows={rows}
                        getRowId={(request) => request.id}
                        minWidth={920}
                        columns={[
                            {
                                id: 'subject',
                                header: 'Subject',
                                primary: true,
                                cell: (request) => (
                                    <button
                                        type="button"
                                        className="text-left hover:underline"
                                        onClick={() => {
                                            setSelected(request.id)
                                        }}
                                    >
                                        {request.subjectEmail}
                                        <span className="text-muted-foreground block font-mono text-xs">
                                            {request.subjectUserId ??
                                                'no account id'}
                                        </span>
                                    </button>
                                ),
                            },
                            {
                                id: 'kind',
                                header: 'Kind',
                                cell: (request) => (
                                    <Badge>{request.kind}</Badge>
                                ),
                            },
                            {
                                id: 'status',
                                header: 'Status',
                                cell: (request) => (
                                    <StatusMark
                                        tone={dsarStatusTone(request.status)}
                                        word={request.status}
                                    />
                                ),
                            },
                            {
                                id: 'refusal',
                                header: 'Refusal',
                                hideBelow: 'md',
                                cell: (request) =>
                                    request.refusalCode === null ? (
                                        <span className="text-muted-foreground">
                                            —
                                        </span>
                                    ) : (
                                        <span className="text-sm">
                                            <span className="font-mono">
                                                {request.refusalCode}
                                            </span>
                                            <span className="text-muted-foreground block max-w-72 truncate">
                                                {request.refusalReason}
                                            </span>
                                        </span>
                                    ),
                            },
                            {
                                id: 'sources',
                                header: 'Sources',
                                hideBelow: 'lg',
                                cell: (request) =>
                                    request.sources.length === 0
                                        ? '—'
                                        : `${String(
                                              request.sources.filter(
                                                  (source) =>
                                                      source.status ===
                                                      'collected'
                                              ).length
                                          )}/${String(request.sources.length)} collected`,
                            },
                            {
                                id: 'created',
                                header: 'Requested',
                                align: 'end',
                                cell: (request) => (
                                    <Time value={request.createdAt} />
                                ),
                            },
                            {
                                id: 'actions',
                                header: 'Actions',
                                align: 'end',
                                cell: (request) => (
                                    <Button
                                        size="sm"
                                        variant="quiet"
                                        disabled={request.artifact === null}
                                        onClick={() => {
                                            downloadDsar(request)
                                        }}
                                    >
                                        <Download aria-hidden />
                                        Download
                                    </Button>
                                ),
                            },
                        ]}
                        empty={
                            <EmptyState
                                title="No DSAR request recorded"
                                hint="An export or an erasure decision writes the first row."
                            />
                        }
                    />
                )}
            </Panel>

            <ExportSheet open={exporting} onOpenChange={setExporting} />
            <ErasureSheet open={erasing} onOpenChange={setErasing} />

            {selected === null ? null : (
                <Sheet
                    open
                    onOpenChange={(open) => {
                        if (!open) setSelected(null)
                    }}
                >
                    <SheetContent
                        size="lg"
                        title="DSAR request"
                        description="The recorded decision, sources and artifact."
                        footer={
                            <SheetClose asChild>
                                <Button variant="secondary">Close</Button>
                            </SheetClose>
                        }
                    >
                        {detail.isError ? (
                            <ReadError
                                what="the DSAR request"
                                onRetry={() => void detail.refetch()}
                            />
                        ) : detail.data === undefined ? null : (
                            <div className="space-y-4">
                                <InlineAlert
                                    tone={
                                        detail.data.status === 'failed'
                                            ? 'danger'
                                            : detail.data.status === 'refused'
                                              ? 'warn'
                                              : 'info'
                                    }
                                    title={`${detail.data.kind} ${detail.data.status}`}
                                >
                                    {detail.data.refusalReason ??
                                        detail.data.reason ??
                                        'No refusal or failure reason was recorded.'}
                                </InlineAlert>
                                <CodeBlock
                                    label="DSAR artifact"
                                    code={
                                        detail.data.artifact === null
                                            ? 'No artifact: this request was refused or failed.'
                                            : JSON.stringify(
                                                  detail.data.artifact,
                                                  null,
                                                  2
                                              )
                                    }
                                    lang="json"
                                    maxHeight="28rem"
                                />
                            </div>
                        )}
                    </SheetContent>
                </Sheet>
            )}
        </div>
    )
}

function ExportSheet({
    open,
    onOpenChange,
}: {
    open: boolean
    onOpenChange: (open: boolean) => void
}) {
    const mutation = useDsarExport()
    const [userId, setUserId] = useState('')
    const [email, setEmail] = useState('')

    return (
        <>
            <Sheet open={open} onOpenChange={onOpenChange}>
                <SheetContent
                    size="md"
                    title="Export subject data"
                    description="Reads every source the platform holds. An unavailable source is marked in the artifact and makes the export incomplete."
                    footer={
                        <>
                            <Button
                                onClick={() => {
                                    onOpenChange(false)
                                }}
                            >
                                Cancel
                            </Button>
                            <Button
                                loading={mutation.pending}
                                disabled={email.trim() === ''}
                                onClick={() => {
                                    mutation.mutate({
                                        subjectEmail: email.trim(),
                                        ...(userId.trim() === ''
                                            ? {}
                                            : {
                                                  subjectUserId: userId.trim(),
                                              }),
                                    })
                                }}
                            >
                                Export
                            </Button>
                        </>
                    }
                >
                    <div className="space-y-4">
                        <Field label="Subject user id">
                            <TextInput
                                value={userId}
                                onChange={(event) => {
                                    setUserId(event.target.value)
                                }}
                                placeholder="Optional; the email is always recorded"
                            />
                        </Field>
                        <Field label="Subject email">
                            <TextInput
                                type="email"
                                value={email}
                                onChange={(event) => {
                                    setEmail(event.target.value)
                                }}
                                placeholder="person@example.com"
                            />
                        </Field>
                        {mutation.isError ? (
                            <InlineAlert tone="danger" title="Export failed">
                                {mutation.error instanceof Error
                                    ? mutation.error.message
                                    : 'The API did not answer.'}
                            </InlineAlert>
                        ) : null}
                        {mutation.data ? (
                            <ExportOutcome plan={mutation.data.plan} />
                        ) : null}
                    </div>
                </SheetContent>
            </Sheet>
        </>
    )
}

function ExportOutcome({ plan }: { plan: DsarExportPlan }) {
    return (
        <InlineAlert
            tone={plan.complete ? 'info' : 'warn'}
            title={
                plan.complete
                    ? 'The export is complete'
                    : 'The export is incomplete'
            }
        >
            {plan.complete ? (
                'Every source was collected and the artifact is downloadable from the list.'
            ) : (
                <>
                    <p>{plan.caveats.join(' ')}</p>
                    <ul className="mt-2 space-y-1">
                        {plan.sources
                            .filter((source) => source.status === 'unavailable')
                            .map((source) => (
                                <li key={source.source}>
                                    <span className="font-mono text-xs">
                                        {source.source}
                                    </span>
                                    {' — '}
                                    {source.reason ?? 'unavailable'}
                                </li>
                            ))}
                    </ul>
                </>
            )}
        </InlineAlert>
    )
}

function ErasureSheet({
    open,
    onOpenChange,
}: {
    open: boolean
    onOpenChange: (open: boolean) => void
}) {
    const mutation = useDsarErasure()
    const [userId, setUserId] = useState('')
    const [email, setEmail] = useState('')
    const [reason, setReason] = useState('')
    const [confirming, setConfirming] = useState(false)

    const invalid =
        userId.trim() === '' || email.trim() === '' || reason.trim() === ''

    return (
        <>
            <Sheet open={open} onOpenChange={onOpenChange}>
                <SheetContent
                    size="md"
                    title="Request erasure"
                    description="The decision is recorded before anything is deleted. Refusals are outcomes, not errors."
                    footer={
                        <>
                            <Button
                                onClick={() => {
                                    onOpenChange(false)
                                }}
                            >
                                Cancel
                            </Button>
                            <Button
                                variant="danger"
                                disabled={invalid}
                                onClick={() => {
                                    setConfirming(true)
                                }}
                            >
                                Review consequence
                            </Button>
                        </>
                    }
                >
                    <div className="space-y-4">
                        <Field label="Subject user id">
                            <TextInput
                                value={userId}
                                onChange={(event) => {
                                    setUserId(event.target.value)
                                }}
                                placeholder="The account to anonymise"
                            />
                        </Field>
                        <Field label="Subject email">
                            <TextInput
                                type="email"
                                value={email}
                                onChange={(event) => {
                                    setEmail(event.target.value)
                                }}
                                placeholder="person@example.com"
                            />
                        </Field>
                        <Field label="Reason">
                            <TextInput
                                value={reason}
                                onChange={(event) => {
                                    setReason(event.target.value)
                                }}
                                placeholder="The request and its authority"
                            />
                        </Field>
                        {mutation.isError ? (
                            <InlineAlert tone="danger" title="Erasure failed">
                                {mutation.error instanceof Error
                                    ? mutation.error.message
                                    : 'The API did not answer.'}
                            </InlineAlert>
                        ) : null}
                        {mutation.data ? (
                            <InlineAlert
                                tone={
                                    mutation.data.request.status === 'completed'
                                        ? 'info'
                                        : mutation.data.request.status ===
                                            'refused'
                                          ? 'warn'
                                          : 'danger'
                                }
                                title={`Recorded ${mutation.data.request.status}`}
                            >
                                {mutation.data.request.refusalReason ??
                                    mutation.data.request.reason ??
                                    'No additional reason was recorded.'}
                            </InlineAlert>
                        ) : null}
                    </div>
                </SheetContent>
            </Sheet>

            <ConfirmDialog
                open={confirming}
                onOpenChange={setConfirming}
                title={`Anonymise ${email.trim() || 'this account'}?`}
                consequence={
                    <>
                        <p>
                            The account email, name and image are anonymised;
                            sessions, API keys, passkeys, credential accounts
                            and memberships are removed. The user id stays as a
                            pseudonym so retained audit rows keep their
                            referent.
                        </p>
                        <p className="mt-2">
                            Retained with a legal basis: platform and auth audit
                            rows (GDPR Art.17(3)(b) and (e)), the DSAR log
                            (Art.5(2) and Art.24) and access-review history
                            (Art.17(3)(b) and Art.32).
                        </p>
                    </>
                }
                confirmLabel="Request erasure"
                pending={mutation.pending}
                onConfirm={() => {
                    mutation.mutate(
                        {
                            subjectUserId: userId.trim(),
                            subjectEmail: email.trim(),
                            reason: reason.trim(),
                        },
                        {
                            onSuccess: () => {
                                setConfirming(false)
                                onOpenChange(false)
                            },
                        }
                    )
                }}
            />
        </>
    )
}
