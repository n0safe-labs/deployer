'use client'

import { Bell, RefreshCw } from 'lucide-react'
import { useState } from 'react'

import type { InboxAttentionItem } from '@deployer/bff-contracts'
import {
    Badge,
    ConfirmDialog,
    DataTable,
    EmptyState,
    NotChecked,
    PageFrame,
    PageHeader,
    Pagination,
    ReadError,
    SearchInput,
    clampOffset,
    SegmentedControl,
    Select,
    StaleMarker,
    StatusMark,
    Time,
    type ActionMenuItem,
    Button,
} from '@deployer/ui/dashboard'

import {
    useAttention,
    useBell,
    useDismiss,
    useMarkSeen,
    useRestore,
} from '@/domains/inbox/hooks'
import { savedViewAllowedFilterKeys } from '@deployer/bff-contracts/modules/saved-views'
import { SavedViewControls } from '@/domains/saved-views/components/saved-view-controls'
import { serialiseFilters } from '@/domains/saved-views/models'
import { useSession } from '@/lib/auth'
import { AppLink } from '@/lib/nav/app-link'
import { humanizeStamps } from '@/lib/format/text-humanize/humanize'
import { param } from '@/lib/url-state/search-params/search-params'
import { useUrlState } from '@/lib/url-state/use-search-param'
import { Releases } from '@/routes'

import { ApprovalSheet } from './_components/approval-sheet'
import { AssignSheet } from './_components/assign-sheet'
import {
    bellSummary,
    KINDS,
    kindFilterLabel,
    kindWord,
    OWNER_FILTERS,
    ownerFilterLabel,
    ownerFilterValue,
    ownerIsSomeoneElse,
    ownerLabel,
    SEVERITY_FILTERS,
    severityFilterLabel,
    severityFilterValue,
    severityMark,
    sourceFilterLabel,
    sourceFilterValue,
    SOURCE_FILTERS,
    sourceWords,
} from './_components/inbox-model'
import { InboxTabs } from './_components/inbox-tabs'
import { MaintenanceStrip } from './_components/maintenance-strip'
import { SnoozeDialog } from './_components/snooze-dialog'

const STATES = ['open', 'snoozed', 'dismissed'] as const

const LIST = {
    q: param.string(),
    state: param.oneOf(STATES, 'open'),
    kind: param.oneOf(KINDS, 'all'),
    source: param.oneOf(SOURCE_FILTERS, 'all'),
    severity: param.oneOf(SEVERITY_FILTERS, 'all'),
    owner: param.oneOf(OWNER_FILTERS, 'all'),
    approval: param.string(),
    offset: param.int(0, { min: 0 }),
    limit: param.int(20, { min: 1, max: 100 }),
}

function savedString(value: unknown): string {
    return typeof value === 'string' ? value : ''
}

const STATE_COPY = {
    open: {
        title: 'Nothing needs you right now',
        hint: 'Access approvals, capacity requests, failed releases, silent nodes, incidents, access reviews, failed notification deliveries and edge or mesh faults appear here. The list refreshes when you open or focus this page, and with Refresh.',
    },
    snoozed: {
        title: 'No snoozed rows',
        hint: 'Snooze a row from the open list to quiet it for up to a day. It comes back when the time is up, or restore it now.',
    },
    dismissed: {
        title: 'No dismissed rows',
        hint: 'Dismiss a row from the open list to quiet it until its evidence changes. A dismissed row stays here, and a changed one returns to the open list. You can also restore it now.',
    },
} as const

export default function InboxPage() {
    const { state, set } = useUrlState(LIST, { resetKeys: ['offset'] })
    const kind = state.kind === 'all' ? undefined : state.kind
    const source = sourceFilterValue(state.source)
    const severity = severityFilterValue(state.severity)
    const owner = ownerFilterValue(state.owner)
    const query = useAttention({
        state: state.state,
        ...(kind === undefined ? {} : { kind }),
        ...(source === undefined ? {} : { source }),
        ...(severity === undefined ? {} : { severity }),
        ...(owner === undefined ? {} : { owner }),
        limit: 100,
        offset: 0,
    })
    const bell = useBell()
    const markSeen = useMarkSeen()
    const dismiss = useDismiss()
    const restore = useRestore()
    const { data: session } = useSession()
    const viewerId = session?.user.id ?? null
    const [dismissing, setDismissing] = useState<InboxAttentionItem | null>(
        null
    )
    const [snoozing, setSnoozing] = useState<InboxAttentionItem | null>(null)
    const [assigning, setAssigning] = useState<InboxAttentionItem | null>(null)

    const data = query.data
    const retry = () => {
        void query.refetch()
        void bell.refetch()
    }
    const all = data?.items ?? []
    const needle = state.q.trim().toLowerCase()
    const rows = all.filter(
        (row) =>
            needle === '' ||
            row.title.toLowerCase().includes(needle) ||
            row.detail.toLowerCase().includes(needle) ||
            humanizeStamps(row.detail).toLowerCase().includes(needle)
    )
    const offset = clampOffset(state.offset, state.limit, rows.length)
    const page = rows.slice(offset, offset + state.limit)
    const unseen =
        bell.data?.unseen ?? all.filter((row) => row.seenAt === null).length
    const unread = data ? sourceWords(data.notChecked) : []
    const bellLine = bell.data === undefined ? null : bellSummary(bell.data)

    const rowActions = (row: InboxAttentionItem): ActionMenuItem[] => {
        const open: ActionMenuItem = { label: 'Open', href: row.to }
        // Assignment is allowed on every row, blocking included.
        const assign: ActionMenuItem = {
            label: 'Assign…',
            separatorBefore: true,
            onSelect: () => {
                setAssigning(row)
            },
        }
        if (state.state === 'snoozed' || state.state === 'dismissed') {
            return [
                open,
                assign,
                {
                    label:
                        state.state === 'snoozed'
                            ? 'Unsnooze and return to open'
                            : 'Restore to open',
                    separatorBefore: true,
                    onSelect: () => {
                        restore.mutate({ fingerprint: row.fingerprint })
                    },
                },
            ]
        }
        if (!row.quietable) {
            return [
                open,
                assign,
                {
                    label: 'Snooze and dismiss are off: a blocking row stays until it is fixed',
                    disabled: true,
                    separatorBefore: true,
                },
            ]
        }
        return [
            open,
            assign,
            {
                label: 'Snooze…',
                separatorBefore: true,
                onSelect: () => {
                    setSnoozing(row)
                },
            },
            {
                label: 'Dismiss',
                tone: 'danger' as const,
                separatorBefore: true,
                onSelect: () => {
                    setDismissing(row)
                },
            },
        ]
    }

    return (
        <PageFrame>
            <PageHeader
                title="Inbox"
                description="Access approvals, capacity requests, incidents, access reviews and platform faults that need a person. Release approvals parked before production are in Releases."
                actions={
                    <>
                        <Button asChild variant="secondary">
                            <AppLink href={Releases()}>
                                Release approvals
                            </AppLink>
                        </Button>
                        <Button
                            variant="secondary"
                            loading={query.isFetching}
                            onClick={retry}
                        >
                            <RefreshCw aria-hidden />
                            Refresh
                        </Button>
                        {state.state === 'open' ? (
                            <Button
                                variant="secondary"
                                loading={markSeen.pending}
                                disabled={unseen === 0}
                                title={
                                    unseen === 0
                                        ? 'Nothing new to mark'
                                        : undefined
                                }
                                onClick={() => {
                                    markSeen.mutate({})
                                }}
                            >
                                Mark all as seen
                            </Button>
                        ) : null}
                    </>
                }
            />
            <MaintenanceStrip />
            <InboxTabs />

            {bellLine !== null ? (
                <div
                    className="text-muted-foreground flex items-center gap-2 text-sm"
                    aria-live="polite"
                >
                    <Bell aria-hidden className="size-4" />
                    <span>{bellLine}</span>
                </div>
            ) : null}

            {data && unread.length > 0 && rows.length > 0 ? (
                <NotChecked sources={unread} onRetry={retry}>
                    Rows from these sources may be missing. The rows below came
                    from the sources that answered.
                </NotChecked>
            ) : null}

            {query.isError && data !== undefined ? (
                <StaleMarker since={query.errorUpdatedAt} onRetry={retry} />
            ) : null}

            <DataTable
                caption="Inbox rows"
                rows={page}
                getRowId={(row) => row.fingerprint}
                columns={[
                    {
                        id: 'title',
                        header: 'Needs you',
                        primary: true,
                        cell: (row) => (
                            <span className="flex flex-wrap items-center gap-2">
                                <AppLink
                                    href={row.to}
                                    className="font-medium hover:underline"
                                >
                                    {row.title}
                                </AppLink>
                                {row.seenAt === null &&
                                state.state === 'open' ? (
                                    <Badge>New</Badge>
                                ) : null}
                                {row.snoozedUntil !== null ? (
                                    <span className="text-muted-foreground text-xs">
                                        Back <Time value={row.snoozedUntil} />
                                        {row.snoozedByUserId !== null ? (
                                            <>
                                                {' — Snoozed by '}
                                                {row.snoozedByName ??
                                                    'another operator'}
                                                {row.snoozeReason !== null
                                                    ? ` — ${row.snoozeReason}`
                                                    : ''}
                                            </>
                                        ) : null}
                                    </span>
                                ) : null}
                            </span>
                        ),
                    },
                    {
                        id: 'severity',
                        header: 'Severity',
                        cell: (row) => (
                            <StatusMark {...severityMark(row.severity)} />
                        ),
                    },
                    {
                        id: 'kind',
                        header: 'Kind',
                        hideBelow: 'md',
                        cell: (row) => kindWord(row.kind),
                    },
                    {
                        id: 'detail',
                        header: 'Detail',
                        hideBelow: 'lg',
                        cell: (row) => (
                            <span className="text-muted-foreground line-clamp-2">
                                {humanizeStamps(row.detail)}
                            </span>
                        ),
                    },
                    {
                        id: 'age',
                        header: 'Age',
                        align: 'end',
                        hideBelow: 'sm',
                        cell: (row) => <Time value={row.firstSeenAt} />,
                    },
                    {
                        id: 'owner',
                        header: 'Owner',
                        hideBelow: 'md',
                        cell: (row) => (
                            <span className="flex flex-wrap items-center gap-2">
                                <span>{ownerLabel(row, viewerId)}</span>
                                {ownerIsSomeoneElse(row, viewerId) ? (
                                    <Badge>Assigned to someone else</Badge>
                                ) : null}
                            </span>
                        ),
                    },
                ]}
                toolbar={
                    <div className="flex flex-wrap items-center gap-3">
                        <SearchInput
                            className="max-w-xs"
                            aria-label="Search inbox rows"
                            placeholder="Search title or detail"
                            value={state.q}
                            onValueChange={(q) => {
                                set({ q })
                            }}
                            debounceMs={250}
                        />
                        <SegmentedControl
                            aria-label="Show"
                            value={state.state}
                            onValueChange={(next) => {
                                set({ state: next as (typeof STATES)[number] })
                            }}
                            options={[
                                { value: 'open', label: 'Open' },
                                { value: 'snoozed', label: 'Snoozed' },
                                { value: 'dismissed', label: 'Dismissed' },
                            ]}
                        />
                        <Select
                            aria-label="Kind"
                            value={state.kind}
                            onValueChange={(next) => {
                                set({ kind: next as (typeof KINDS)[number] })
                            }}
                            options={KINDS.map((kindOption) => ({
                                value: kindOption,
                                label: kindFilterLabel(kindOption),
                            }))}
                        />
                        <Select
                            aria-label="Source"
                            value={state.source}
                            onValueChange={(next) => {
                                set({
                                    source: next as (typeof SOURCE_FILTERS)[number],
                                })
                            }}
                            options={SOURCE_FILTERS.map((sourceOption) => ({
                                value: sourceOption,
                                label: sourceFilterLabel(sourceOption),
                            }))}
                        />
                        <Select
                            aria-label="Severity"
                            value={state.severity}
                            onValueChange={(next) => {
                                set({
                                    severity:
                                        next as (typeof SEVERITY_FILTERS)[number],
                                })
                            }}
                            options={SEVERITY_FILTERS.map((severityOption) => ({
                                value: severityOption,
                                label: severityFilterLabel(severityOption),
                            }))}
                        />
                        <Select
                            aria-label="Owner"
                            value={state.owner}
                            onValueChange={(next) => {
                                set({
                                    owner: next as (typeof OWNER_FILTERS)[number],
                                })
                            }}
                            options={OWNER_FILTERS.map((ownerOption) => ({
                                value: ownerOption,
                                label: ownerFilterLabel(ownerOption),
                            }))}
                        />
                        <SavedViewControls
                            screen="inbox"
                            currentFilters={serialiseFilters(
                                savedViewAllowedFilterKeys.inbox,
                                {
                                    q: state.q,
                                    state: state.state,
                                    kind: state.kind,
                                    source: state.source,
                                    severity: state.severity,
                                    owner: state.owner,
                                    approval: state.approval,
                                }
                            )}
                            filtersActive={
                                state.q !== '' ||
                                state.state !== 'open' ||
                                state.kind !== 'all' ||
                                state.source !== 'all' ||
                                state.severity !== 'all' ||
                                state.owner !== 'all' ||
                                state.approval !== ''
                            }
                            onApply={(view) => {
                                const filters = view.filters
                                const nextState = savedString(filters.state)
                                const nextKind = savedString(filters.kind)
                                const nextSource = savedString(filters.source)
                                const nextSeverity = savedString(
                                    filters.severity
                                )
                                const nextOwner = savedString(filters.owner)
                                set({
                                    q: savedString(filters.q),
                                    state: (
                                        STATES as readonly string[]
                                    ).includes(nextState)
                                        ? (nextState as (typeof STATES)[number])
                                        : 'open',
                                    kind: (KINDS as readonly string[]).includes(
                                        nextKind
                                    )
                                        ? (nextKind as (typeof KINDS)[number])
                                        : 'all',
                                    source: (
                                        SOURCE_FILTERS as readonly string[]
                                    ).includes(nextSource)
                                        ? (nextSource as (typeof SOURCE_FILTERS)[number])
                                        : 'all',
                                    severity: (
                                        SEVERITY_FILTERS as readonly string[]
                                    ).includes(nextSeverity)
                                        ? (nextSeverity as (typeof SEVERITY_FILTERS)[number])
                                        : 'all',
                                    owner: (
                                        OWNER_FILTERS as readonly string[]
                                    ).includes(nextOwner)
                                        ? (nextOwner as (typeof OWNER_FILTERS)[number])
                                        : 'all',
                                    approval: savedString(filters.approval),
                                    offset: 0,
                                })
                            }}
                        />
                    </div>
                }
                pending={query.isPending || query.isFetching}
                error={
                    query.isError && !data ? (
                        <ReadError what="the inbox" onRetry={retry} />
                    ) : undefined
                }
                notChecked={
                    data && rows.length === 0 && unread.length > 0 ? (
                        <NotChecked sources={unread} onRetry={retry}>
                            No rows came from the sources that answered, and the
                            sources above could not be read. The inbox may not
                            be empty.
                        </NotChecked>
                    ) : undefined
                }
                empty={
                    state.kind === 'all' &&
                    state.source === 'all' &&
                    state.severity === 'all' &&
                    state.owner === 'all' &&
                    (needle === '' || all.length === 0) ? (
                        <EmptyState {...STATE_COPY[state.state]} />
                    ) : (
                        <EmptyState
                            title={
                                needle === ''
                                    ? 'No rows of this kind'
                                    : 'No row matches this search'
                            }
                            hint={
                                needle === ''
                                    ? 'Change the kind, source or severity to see the rest of the queue.'
                                    : 'Search titles and details, or clear the search to see the rest of the queue.'
                            }
                            action={
                                <Button
                                    onClick={() => {
                                        set({
                                            q: '',
                                            kind: 'all',
                                            source: 'all',
                                            severity: 'all',
                                            owner: 'all',
                                        })
                                    }}
                                >
                                    Clear filters
                                </Button>
                            }
                        />
                    )
                }
                rowActions={rowActions}
                rowActionsLabel={(row) => `Actions for ${row.title}`}
                link={AppLink}
                footer={
                    <Pagination
                        offset={offset}
                        limit={state.limit}
                        total={rows.length}
                        disabled={query.isFetching}
                        onOffsetChange={(next) => {
                            set({ offset: next })
                        }}
                        onLimitChange={(limit) => {
                            set({ limit, offset: 0 })
                        }}
                    />
                }
            />

            <ConfirmDialog
                open={dismissing !== null}
                onOpenChange={(open) => {
                    if (!open) setDismissing(null)
                }}
                title={`Dismiss “${dismissing?.title ?? ''}”?`}
                consequence="It leaves your open list and comes back only if its evidence changes. The condition itself is not resolved."
                confirmLabel="Dismiss row"
                destructive={false}
                pending={dismiss.pending}
                onConfirm={async () => {
                    if (dismissing) {
                        await dismiss.mutateAsync({
                            fingerprint: dismissing.fingerprint,
                        })
                    }
                }}
            />

            <SnoozeDialog
                key={snoozing?.fingerprint ?? 'none'}
                row={snoozing}
                onClose={() => {
                    setSnoozing(null)
                }}
            />

            <AssignSheet
                row={assigning}
                onClose={() => {
                    setAssigning(null)
                }}
            />

            <ApprovalSheet
                approvalId={state.approval === '' ? null : state.approval}
                onClose={() => {
                    set({ approval: '' })
                }}
            />
        </PageFrame>
    )
}
