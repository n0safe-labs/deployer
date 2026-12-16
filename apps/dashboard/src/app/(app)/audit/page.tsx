'use client'

import { Download, ShieldCheck } from 'lucide-react'
import { useMemo, useState } from 'react'

import type { PlatformAuditEvent } from '@deployer/bff-contracts'
import { savedViewAllowedFilterKeys } from '@deployer/bff-contracts/modules/saved-views'
import {
    Badge,
    Button,
    DataTable,
    EmptyState,
    Field,
    InlineAlert,
    KeyValueList,
    PageFrame,
    PageHeader,
    ReadError,
    SearchInput,
    Sheet,
    SheetClose,
    SheetContent,
    StatusMark,
    TextInput,
    Time,
} from '@deployer/ui/dashboard'

import {
    auditListQuery,
    useExportPlatformAudit,
    usePlatformAudit,
    useVerifyPlatformAudit,
} from '@/domains/platform-audit/hooks'
import { AUDIT_COPY } from '@/domains/platform-audit/platform-audit-copy'
import { SavedViewControls } from '@/domains/saved-views/components/saved-view-controls'
import { serialiseFilters } from '@/domains/saved-views/models'
import { AppLink } from '@/lib/nav/app-link'
import { param } from '@/lib/url-state/search-params/search-params'
import { useUrlState } from '@/lib/url-state/use-search-param'
import { AccessAudit } from '@/routes'

import { DsarSection } from './_components/dsar-section'
import { EvidenceSection } from './_components/evidence-section'
import { RetentionSection } from './_components/retention-section'

const FILTERS = {
    q: param.string(),
    action: param.string(),
    actor: param.string(),
    resource: param.string(),
    project: param.string(),
    service: param.string(),
    from: param.string(),
    to: param.string(),
    correlation: param.string(),
    request: param.string(),
    trace: param.string(),
}

function savedString(value: unknown): string {
    return typeof value === 'string' ? value : ''
}

function resultOf(event: PlatformAuditEvent): {
    tone: 'live' | 'fault'
    word: string
} {
    const status = event.metadata.status
    if (typeof status === 'number' && status >= 400) {
        return { tone: 'fault', word: `Refused (${String(status)})` }
    }
    return {
        tone: 'live',
        word: typeof status === 'number' ? `Done (${String(status)})` : 'Done',
    }
}

/**
 * The platform audit log: a tamper-evident list of the privileged mutations the platform
 * performed, with a detail sheet that shows only the safe metadata and the chain hashes.
 *
 * The values a request carried — bodies, headers, variable values — are not rendered because they
 * are not stored; the "changed keys" line is the only field-name-level detail there is.
 */
export default function PlatformAuditPage() {
    const { state, set, reset } = useUrlState(FILTERS)
    const query = usePlatformAudit({
        from: state.from,
        to: state.to,
        actor: state.actor,
        action: state.action,
        resourceType: state.resource,
        projectId: state.project,
        serviceId: state.service,
        correlationId: state.correlation,
        requestId: state.request,
        traceparent: state.trace,
        text: state.q,
    })
    const verify = useVerifyPlatformAudit()
    const exportAudit = useExportPlatformAudit()
    const [open, setOpen] = useState<PlatformAuditEvent | null>(null)

    const downloadExport = () => {
        exportAudit.mutate(
            {
                ...auditListQuery({
                    from: state.from,
                    to: state.to,
                    actor: state.actor,
                    action: state.action,
                    resourceType: state.resource,
                    projectId: state.project,
                    serviceId: state.service,
                    correlationId: state.correlation,
                    requestId: state.request,
                    traceparent: state.trace,
                    text: state.q,
                }),
                format: 'ndjson',
                limit: 10_000,
            },
            {
                onSuccess: (file) => {
                    const url = URL.createObjectURL(
                        new Blob([file.text], { type: file.mediaType })
                    )
                    const link = document.createElement('a')
                    link.href = url
                    link.download = file.filename
                    link.click()
                    URL.revokeObjectURL(url)
                },
            }
        )
    }

    const rows = useMemo(
        () => query.data?.pages.flatMap((page) => page.items) ?? [],
        [query.data]
    )
    const filtered =
        state.q !== '' ||
        state.action !== '' ||
        state.actor !== '' ||
        state.resource !== '' ||
        state.project !== '' ||
        state.service !== '' ||
        state.from !== '' ||
        state.to !== '' ||
        state.correlation !== '' ||
        state.request !== '' ||
        state.trace !== ''
    const retry = () => void query.refetch()

    return (
        <PageFrame>
            <PageHeader
                title="Audit"
                description="Privileged changes made through the console and API, in order, with a hash chain that makes an altered row visible."
                actions={
                    <>
                        <Button
                            variant="secondary"
                            loading={exportAudit.isPending}
                            onClick={downloadExport}
                        >
                            <Download aria-hidden />
                            Export NDJSON
                        </Button>
                        <Button
                            variant="secondary"
                            loading={verify.isPending}
                            onClick={() => {
                                verify.mutate({ limit: 5000 })
                            }}
                        >
                            <ShieldCheck aria-hidden />
                            Verify chain
                        </Button>
                    </>
                }
            />

            <InlineAlert tone="info" title="This is the platform change log">
                The hash-chained log records privileged mutations made through
                the console and API. Sign-in, session and authorization events
                live in{' '}
                <AppLink
                    href={AccessAudit()}
                    className="font-medium underline underline-offset-2"
                >
                    Access audit
                </AppLink>
                , a separate store that is not part of this chain.
            </InlineAlert>

            {verify.data ? (
                <InlineAlert
                    tone={verify.data.ok ? 'info' : 'danger'}
                    title={
                        verify.data.ok
                            ? 'The chain verifies'
                            : 'The chain is broken'
                    }
                >
                    {verify.data.ok ? (
                        <>
                            Checked the newest {verify.data.checked} event
                            {verify.data.checked === 1 ? '' : 's'}. Older events
                            and their checkpoints were not checked, and the list
                            filters above do not narrow this check.
                        </>
                    ) : verify.data.broken === null ? (
                        <>
                            A row did not verify, but the verifier named no
                            event.
                        </>
                    ) : (
                        <>
                            {verify.data.broken.checkpointId === undefined ? (
                                <>
                                    Event{' '}
                                    <span className="font-mono">
                                        {verify.data.broken.id}
                                    </span>{' '}
                                    ({verify.data.broken.action}) failed
                                    with{' '}
                                </>
                            ) : (
                                <>
                                    Checkpoint{' '}
                                    <span className="font-mono">
                                        {verify.data.broken.checkpointId}
                                    </span>{' '}
                                    failed with{' '}
                                </>
                            )}
                            <span className="font-mono">
                                {verify.data.broken.reason}
                            </span>
                            {verify.data.broken.checkpointId === undefined ? (
                                <>. Everything before it verified.</>
                            ) : (
                                <>
                                    . A checkpoint is the retention anchor, so
                                    the rows it covers are no longer proven.
                                </>
                            )}
                        </>
                    )}
                </InlineAlert>
            ) : null}
            {verify.error ? (
                <InlineAlert tone="danger" title="Could not verify the chain">
                    {verify.error instanceof Error
                        ? verify.error.message
                        : 'The API did not answer.'}
                </InlineAlert>
            ) : null}
            {exportAudit.error ? (
                <InlineAlert tone="danger" title="Could not export the log">
                    {exportAudit.error instanceof Error
                        ? exportAudit.error.message
                        : 'The API did not answer.'}
                </InlineAlert>
            ) : null}

            <DataTable
                caption="Platform audit log"
                rows={rows}
                getRowId={(event) => String(event.id)}
                minWidth={860}
                maxHeight="none"
                columns={[
                    {
                        id: 'summary',
                        header: 'What changed',
                        primary: true,
                        cell: (event) => (
                            <button
                                type="button"
                                className="text-left hover:underline"
                                onClick={() => {
                                    setOpen(event)
                                }}
                            >
                                {event.summary}
                            </button>
                        ),
                    },
                    {
                        id: 'action',
                        header: 'Action',
                        hideBelow: 'sm',
                        cell: (event) => (
                            <span className="font-mono text-xs">
                                {event.action}
                            </span>
                        ),
                    },
                    {
                        id: 'actor',
                        header: 'Who',
                        hideBelow: 'md',
                        cell: (event) => (
                            <span className="block max-w-48 truncate">
                                {event.actorLabel}
                            </span>
                        ),
                    },
                    {
                        id: 'resource',
                        header: 'Resource',
                        hideBelow: 'lg',
                        cell: (event) => (
                            <span className="flex flex-wrap items-center gap-1">
                                <Badge>{event.resourceType}</Badge>
                                {event.resourceId ? (
                                    <span className="font-mono text-xs">
                                        {event.resourceId.slice(0, 12)}
                                        {event.resourceId.length > 12
                                            ? '…'
                                            : ''}
                                    </span>
                                ) : null}
                            </span>
                        ),
                    },
                    {
                        id: 'result',
                        header: 'Result',
                        hideBelow: 'sm',
                        cell: (event) => {
                            const result = resultOf(event)
                            return (
                                <StatusMark
                                    tone={result.tone}
                                    word={result.word}
                                />
                            )
                        },
                    },
                    {
                        id: 'when',
                        header: 'When',
                        align: 'end',
                        cell: (event) => <Time value={event.occurredAt} />,
                    },
                ]}
                toolbar={
                    <div className="space-y-3">
                        <div className="flex flex-wrap items-end gap-3">
                            <Field label="Search" hideLabel>
                                <SearchInput
                                    className="w-64"
                                    value={state.q}
                                    onValueChange={(q) => {
                                        set({ q })
                                    }}
                                    placeholder="Summary, actor or id"
                                    debounceMs={300}
                                />
                            </Field>
                            <Field label="Action">
                                <SearchInput
                                    className="w-44"
                                    value={state.action}
                                    onValueChange={(action) => {
                                        set({ action })
                                    }}
                                    placeholder="service.create"
                                    debounceMs={300}
                                />
                            </Field>
                            <Field label="Actor id">
                                <SearchInput
                                    className="w-44"
                                    value={state.actor}
                                    onValueChange={(actor) => {
                                        set({ actor })
                                    }}
                                    placeholder="user id"
                                    debounceMs={300}
                                />
                            </Field>
                            <Field label="Resource type">
                                <SearchInput
                                    className="w-40"
                                    value={state.resource}
                                    onValueChange={(resource) => {
                                        set({ resource })
                                    }}
                                    placeholder="service"
                                    debounceMs={300}
                                />
                            </Field>
                        </div>
                        <div className="flex flex-wrap items-end gap-3">
                            <Field label="Project id">
                                <SearchInput
                                    className="w-44"
                                    value={state.project}
                                    onValueChange={(project) => {
                                        set({ project })
                                    }}
                                    placeholder="project id"
                                    debounceMs={300}
                                />
                            </Field>
                            <Field label="Service id">
                                <SearchInput
                                    className="w-44"
                                    value={state.service}
                                    onValueChange={(service) => {
                                        set({ service })
                                    }}
                                    placeholder="service id"
                                    debounceMs={300}
                                />
                            </Field>
                            <Field label="From">
                                <TextInput
                                    type="date"
                                    className="w-40"
                                    value={state.from}
                                    {...(state.to === ''
                                        ? {}
                                        : { max: state.to })}
                                    onChange={(event) => {
                                        set({ from: event.target.value })
                                    }}
                                />
                            </Field>
                            <Field label="To">
                                <TextInput
                                    type="date"
                                    className="w-40"
                                    value={state.to}
                                    {...(state.from === ''
                                        ? {}
                                        : { min: state.from })}
                                    onChange={(event) => {
                                        set({ to: event.target.value })
                                    }}
                                />
                            </Field>
                            <Field label={AUDIT_COPY.correlationLabel}>
                                <SearchInput
                                    className="w-44"
                                    value={state.correlation}
                                    onValueChange={(correlation) => {
                                        set({ correlation })
                                    }}
                                    placeholder={
                                        AUDIT_COPY.correlationPlaceholder
                                    }
                                    debounceMs={300}
                                />
                            </Field>
                            <Field label={AUDIT_COPY.requestLabel}>
                                <SearchInput
                                    className="w-44"
                                    value={state.request}
                                    onValueChange={(request) => {
                                        set({ request })
                                    }}
                                    placeholder={AUDIT_COPY.requestPlaceholder}
                                    debounceMs={300}
                                />
                            </Field>
                            <Field label={AUDIT_COPY.traceparentLabel}>
                                <SearchInput
                                    className="w-52"
                                    value={state.trace}
                                    onValueChange={(trace) => {
                                        set({ trace })
                                    }}
                                    placeholder={
                                        AUDIT_COPY.traceparentPlaceholder
                                    }
                                    debounceMs={300}
                                />
                            </Field>
                            <SavedViewControls
                                screen="audit"
                                projectId={
                                    state.project === ''
                                        ? undefined
                                        : state.project
                                }
                                currentFilters={serialiseFilters(
                                    savedViewAllowedFilterKeys.audit,
                                    {
                                        q: state.q,
                                        action: state.action,
                                        actor: state.actor,
                                        resource: state.resource,
                                        project: state.project,
                                        service: state.service,
                                        from: state.from,
                                        to: state.to,
                                    }
                                )}
                                filtersActive={filtered}
                                allowStaleApply
                                onApply={(view) => {
                                    const filters = view.filters
                                    set({
                                        q: savedString(filters.q),
                                        action: savedString(filters.action),
                                        actor: savedString(filters.actor),
                                        resource: savedString(filters.resource),
                                        project: savedString(filters.project),
                                        service: savedString(filters.service),
                                        from: savedString(filters.from),
                                        to: savedString(filters.to),
                                        correlation: '',
                                        request: '',
                                        trace: '',
                                    })
                                }}
                            />
                            {filtered ? (
                                <Button variant="quiet" onClick={reset}>
                                    Clear filters
                                </Button>
                            ) : null}
                        </div>
                    </div>
                }
                loading={query.isPending}
                error={
                    query.isError && query.data === undefined ? (
                        <ReadError
                            what="the platform audit log"
                            onRetry={retry}
                        />
                    ) : undefined
                }
                empty={
                    <EmptyState
                        title={
                            filtered
                                ? 'No event matches'
                                : 'No privileged change recorded yet'
                        }
                        hint={
                            filtered
                                ? 'Widen the filters or clear the search. New events appear as they happen.'
                                : 'Creating a service, changing a variable or deploying a release writes the first row.'
                        }
                        action={
                            filtered ? (
                                <Button variant="secondary" onClick={reset}>
                                    Clear filters
                                </Button>
                            ) : undefined
                        }
                    />
                }
                footer={
                    <div className="flex items-center justify-between gap-3 px-4 py-3">
                        <p className="text-muted-foreground text-sm">
                            {rows.length} event{rows.length === 1 ? '' : 's'}{' '}
                            loaded.
                        </p>
                        {query.hasNextPage ? (
                            <Button
                                variant="secondary"
                                loading={query.isFetchingNextPage}
                                onClick={() => void query.fetchNextPage()}
                            >
                                Load older events
                            </Button>
                        ) : null}
                    </div>
                }
            />

            <div className="space-y-6">
                <RetentionSection />
                <EvidenceSection />
                <DsarSection />
            </div>

            {open ? (
                <Sheet
                    open
                    onOpenChange={(next) => {
                        if (!next) setOpen(null)
                    }}
                >
                    <SheetContent
                        size="lg"
                        title={open.action}
                        description={open.summary}
                        footer={
                            <SheetClose asChild>
                                <Button variant="secondary">Close</Button>
                            </SheetClose>
                        }
                    >
                        <div className="space-y-6">
                            <KeyValueList
                                items={[
                                    {
                                        label: 'When',
                                        value: (
                                            <Time
                                                value={open.occurredAt}
                                                mode="absolute"
                                            />
                                        ),
                                    },
                                    { label: 'Actor', value: open.actorLabel },
                                    {
                                        label: 'Actor id',
                                        value: open.actorUserId,
                                        mono: true,
                                    },
                                    {
                                        label: 'Resource type',
                                        value: open.resourceType,
                                    },
                                    {
                                        label: 'Resource id',
                                        value: open.resourceId,
                                        mono: true,
                                    },
                                    {
                                        label: 'Project id',
                                        value: open.projectId,
                                        mono: true,
                                    },
                                    {
                                        label: 'Service id',
                                        value: open.serviceId,
                                        mono: true,
                                    },
                                    ...(open.correlationId === null
                                        ? []
                                        : [
                                              {
                                                  label: AUDIT_COPY.correlationDetailLabel,
                                                  value: open.correlationId,
                                                  mono: true,
                                              },
                                          ]),
                                    ...(open.requestId === null
                                        ? []
                                        : [
                                              {
                                                  label: AUDIT_COPY.requestDetailLabel,
                                                  value: open.requestId,
                                                  mono: true,
                                              },
                                          ]),
                                    ...(open.traceparent === null
                                        ? []
                                        : [
                                              {
                                                  label: AUDIT_COPY.traceparentDetailLabel,
                                                  value: open.traceparent,
                                                  mono: true,
                                              },
                                          ]),
                                    { label: 'IP', value: open.ip },
                                    {
                                        label: 'User agent',
                                        value: open.userAgent,
                                    },
                                ]}
                            />

                            <div className="space-y-2">
                                <h2 className="text-sm font-medium">
                                    Safe metadata
                                </h2>
                                <p className="text-muted-foreground text-sm">
                                    Only the request method, path, status and
                                    changed field names are recorded. Bodies,
                                    headers and values are not.
                                </p>
                                <KeyValueList
                                    items={[
                                        {
                                            label: 'Method',
                                            value: open.metadata.method,
                                        },
                                        {
                                            label: 'Path',
                                            value: open.metadata.path,
                                            mono: true,
                                        },
                                        {
                                            label: 'Status',
                                            value: open.metadata.status,
                                        },
                                        {
                                            label: 'Changed keys',
                                            value:
                                                open.metadata.changedKeys ===
                                                    undefined ||
                                                open.metadata.changedKeys
                                                    .length === 0
                                                    ? null
                                                    : open.metadata.changedKeys.join(
                                                          ', '
                                                      ),
                                        },
                                    ]}
                                />
                            </div>

                            <div className="space-y-2">
                                <h2 className="text-sm font-medium">
                                    Hash chain
                                </h2>
                                <p className="text-muted-foreground text-sm">
                                    Each row hashes its own fields together with
                                    the previous row&apos;s hash. Editing or
                                    removing a row breaks the next link; “Verify
                                    chain” reports the first event that no
                                    longer matches.
                                </p>
                                <KeyValueList
                                    items={[
                                        {
                                            label: 'Event id',
                                            value: open.id,
                                        },
                                        {
                                            label: 'Previous hash',
                                            value: open.prevHash,
                                            mono: true,
                                        },
                                        {
                                            label: 'Hash',
                                            value: open.hash,
                                            mono: true,
                                        },
                                    ]}
                                />
                            </div>
                        </div>
                    </SheetContent>
                </Sheet>
            ) : null}
        </PageFrame>
    )
}
