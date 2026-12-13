'use client'

import { X } from 'lucide-react'
import { useEffect, useMemo, useState, type ReactNode } from 'react'

import type { AccessAuditEntry } from '@deployer/bff-contracts'
import {
    Badge,
    Button,
    DataTable,
    DropdownMenu,
    DropdownMenuContent,
    DropdownMenuItem,
    DropdownMenuTrigger,
    EmptyState,
    Field,
    IconButton,
    InlineAlert,
    KeyValueList,
    MonoId,
    Popover,
    PopoverContent,
    PopoverTrigger,
    ReadError,
    SearchInput,
    SegmentedControl,
    Select,
    Sheet,
    SheetClose,
    SheetContent,
    StatusMark,
    TextInput,
    Time,
} from '@deployer/ui/dashboard'

import { auditExportFilename } from '@/domains/access/models/format'
import { isForbiddenError } from '@/lib/errors/http-errors'
import {
    useAccessCapabilities,
    useAuditExport,
    useAuditLog,
} from '@/domains/access/hooks'
import { ActorLabelView } from '@/domains/access-extras/actor-label'
import { useActorNames } from '@/domains/access-extras/hooks'
import {
    ACTION_GROUP_LABEL,
    ACTION_GROUPS,
    auditToCsv,
    auditToJson,
    exportFilename,
    filterAudit,
    hasViewFilters,
    OUTCOMES,
    parseSavedFilters,
    RANGES,
    rangeBounds,
    RESOURCE_LABEL,
    RESOURCE_TYPES,
    upsertSavedFilter,
    type SavedFilter,
} from '@/domains/access-extras/model'
import { AppLink } from '@/lib/nav/app-link'
import { param } from '@/lib/url-state/search-params/search-params'
import { useUrlState } from '@/lib/url-state/use-search-param'
import { AccessUsersUserId, Audit, ServicesServiceId } from '@/routes'

const FILTERS = {
    action: param.string(),
    actorId: param.string(),
    targetId: param.string(),
    group: param.oneOf(ACTION_GROUPS, 'all'),
    resource: param.oneOf(RESOURCE_TYPES, 'all'),
    outcome: param.oneOf(OUTCOMES, 'all'),
    range: param.oneOf(RANGES, 'any'),
    from: param.string(),
    to: param.string(),
}

const RANGE_LABEL: Record<(typeof RANGES)[number], string> = {
    any: 'Any time',
    today: 'Today',
    '7d': '7 days',
    '30d': '30 days',
    custom: 'Custom',
}

const STORAGE_KEY = 'deployer.access.audit.saved-filters'

/** The recorded keys an operator reads most; an unknown key keeps its raw name. */
const DETAIL_LABEL: Readonly<Record<string, string>> = {
    from: 'From',
    to: 'To',
    role: 'Role',
    userId: 'Person',
    targetId: 'Target',
    subjectId: 'Subject',
    sessionId: 'Session',
    keyId: 'API key',
    path: 'Path',
    projectId: 'Project',
    environmentId: 'Environment',
    serviceId: 'Service',
    result: 'Recorded result',
}

/**
 * One detail value. A person id links to the account page because that route exists; ids with no
 * detail route stay readable identifiers, and a redacted value never pretends to have content.
 */
function detailValue(
    key: string,
    value: string | null,
    directory: ReadonlyMap<string, { name: string }>
): ReactNode {
    if (value === null) return '—'
    if (['userId', 'targetId', 'subjectId', 'actorId'].includes(key)) {
        const person = directory.get(value)
        if (person !== undefined) {
            return (
                <AppLink
                    href={AccessUsersUserId({ userId: value })}
                    className="hover:underline"
                >
                    {person.name}
                </AppLink>
            )
        }
    }
    if (key === 'path') return <MonoId value={value} />
    if (key === 'serviceId') {
        return (
            <AppLink
                href={ServicesServiceId({ serviceId: value })}
                className="hover:underline"
            >
                <MonoId value={value} short />
            </AppLink>
        )
    }
    if (key.endsWith('Id')) return <MonoId value={value} short />
    return value
}

function readSaved(): SavedFilter[] {
    try {
        return parseSavedFilters(window.localStorage.getItem(STORAGE_KEY))
    } catch {
        return []
    }
}

function writeSaved(list: readonly SavedFilter[]): void {
    try {
        window.localStorage.setItem(STORAGE_KEY, JSON.stringify(list))
    } catch {
        // Storage can be blocked (private window): saved filters then last for this visit only.
    }
}

function download(content: string, filename: string, mime: string) {
    const url = URL.createObjectURL(new Blob([content], { type: mime }))
    const link = document.createElement('a')
    link.href = url
    link.download = filename
    document.body.append(link)
    link.click()
    link.remove()
    URL.revokeObjectURL(url)
}

export default function AuditPage() {
    const { state, set, reset } = useUrlState(FILTERS)
    const caps = useAccessCapabilities()
    const names = useActorNames()
    const query = useAuditLog({
        action: state.action,
        actorId: state.actorId,
        targetId: state.targetId,
    })
    const [open, setOpen] = useState<AccessAuditEntry | null>(null)
    const [saved, setSaved] = useState<SavedFilter[]>([])
    const [savedName, setSavedName] = useState('')
    const exporter = useAuditExport((result) => {
        download(
            result.csv,
            auditExportFilename(new Date()),
            'text/csv;charset=utf-8'
        )
    })

    useEffect(() => {
        // eslint-disable-next-line react-hooks/set-state-in-effect -- read localStorage after mount so the server and first client render agree
        setSaved(readSaved())
    }, [])

    const loaded = useMemo(
        () => query.data?.pages.flatMap((page) => page.items) ?? [],
        [query.data]
    )
    const view = useMemo(
        () => ({
            group: state.group,
            resource: state.resource,
            outcome: state.outcome,
            bounds: rangeBounds(state.range, new Date(), state.from, state.to),
        }),
        [
            state.group,
            state.resource,
            state.outcome,
            state.range,
            state.from,
            state.to,
        ]
    )
    const rows = useMemo(() => filterAudit(loaded, view), [loaded, view])
    const serverFiltered =
        state.action !== '' || state.actorId !== '' || state.targetId !== ''
    const viewFiltered = hasViewFilters(view)
    const filtered = serverFiltered || viewFiltered

    if (caps.known && !caps.can('audit:read')) {
        return (
            <EmptyState
                title="You can’t read the audit log"
                hint="Reading it needs the audit:read capability."
            />
        )
    }

    if (query.isError && loaded.length === 0 && isForbiddenError(query.error)) {
        return (
            <EmptyState
                title="You can’t read this log"
                hint="The server refused this read. Reading the audit log needs the audit:read capability; retrying will not change that."
            />
        )
    }

    const people = [...names.directory.values()].sort((a, b) =>
        a.name.localeCompare(b.name)
    )
    const actorKnown = people.some((person) => person.id === state.actorId)
    const actorOptions = [
        { value: 'anyone', label: 'Anyone' },
        ...people.map((person) => ({
            value: person.id,
            label: person.name,
            description: person.email,
        })),
        ...(state.actorId !== '' && !actorKnown
            ? [
                  {
                      value: state.actorId,
                      label: `Unlisted id ${state.actorId.slice(0, 8)}`,
                  },
              ]
            : []),
    ]
    const canPickActor = people.length > 0

    const saveCurrent = () => {
        const name = savedName.trim()
        if (name === '') return
        const next = upsertSavedFilter(saved, {
            name,
            values: {
                action: state.action,
                actorId: state.actorId,
                targetId: state.targetId,
                group: state.group,
                resource: state.resource,
                outcome: state.outcome,
                range: state.range,
                from: state.from,
                to: state.to,
            },
        })
        setSaved(next)
        writeSaved(next)
        setSavedName('')
    }
    const removeSaved = (name: string) => {
        const next = saved.filter((entry) => entry.name !== name)
        setSaved(next)
        writeSaved(next)
    }

    const exportRows = rows
    const csvFromServer = !viewFiltered
    const csvLabel = csvFromServer
        ? 'CSV, every matching event (up to the server cap)'
        : `CSV, the ${String(exportRows.length)} events shown`

    return (
        <>
            <InlineAlert
                tone="info"
                title="This is the authentication event log"
                action={
                    <AppLink
                        href={Audit()}
                        className="text-primary text-sm font-medium hover:underline"
                    >
                        Open the platform audit log
                    </AppLink>
                }
            >
                Sign-ins, invitations, role changes and key changes for accounts
                appear here. The platform audit log is a separate, hash-chained
                record; this page is not a substitute for it.
            </InlineAlert>
            <DataTable
                caption="Audit log"
                rows={rows}
                getRowId={(row) => String(row.id)}
                minWidth={760}
                maxHeight="none"
                columns={[
                    {
                        id: 'what',
                        header: 'What happened',
                        primary: true,
                        cell: (row) => (
                            <button
                                type="button"
                                className="text-left hover:underline"
                                onClick={() => {
                                    setOpen(row)
                                }}
                            >
                                {row.sentence}
                            </button>
                        ),
                    },
                    {
                        id: 'who',
                        header: 'Who',
                        hideBelow: 'sm',
                        cell: (row) => (
                            <ActorLabelView view={names.resolve(row.actor)} />
                        ),
                    },
                    {
                        id: 'action',
                        header: 'Action',
                        hideBelow: 'md',
                        cell: (row) => (
                            <span className="font-mono text-xs">
                                {row.action}
                            </span>
                        ),
                    },
                    {
                        id: 'result',
                        header: 'Result',
                        cell: (row) =>
                            row.result === 'success' ? (
                                <StatusMark tone="live" word="Done" />
                            ) : (
                                <StatusMark tone="fault" word="Refused" />
                            ),
                    },
                    {
                        id: 'at',
                        header: 'When',
                        align: 'end',
                        cell: (row) => <Time value={row.createdAt} />,
                    },
                ]}
                toolbar={
                    <div className="space-y-3">
                        <div className="flex flex-wrap items-end gap-3">
                            <Field
                                label="Action"
                                hint="Exact name, such as role-change."
                            >
                                <SearchInput
                                    className="w-48"
                                    value={state.action}
                                    onValueChange={(action) => {
                                        set({ action })
                                    }}
                                    debounceMs={300}
                                />
                            </Field>
                            <Field
                                label="Actor"
                                hint={
                                    canPickActor
                                        ? 'Who did it.'
                                        : 'Who did it, by id. People could not be listed.'
                                }
                            >
                                {canPickActor ? (
                                    <div className="w-52">
                                        <Select
                                            value={
                                                state.actorId === ''
                                                    ? 'anyone'
                                                    : state.actorId
                                            }
                                            onValueChange={(actorId) => {
                                                set({
                                                    actorId:
                                                        actorId === 'anyone'
                                                            ? ''
                                                            : actorId,
                                                })
                                            }}
                                            options={actorOptions}
                                        />
                                    </div>
                                ) : (
                                    <SearchInput
                                        className="w-52"
                                        value={state.actorId}
                                        onValueChange={(actorId) => {
                                            set({ actorId })
                                        }}
                                        debounceMs={300}
                                    />
                                )}
                            </Field>
                            <Field label="Target id" hint="Who it happened to.">
                                <SearchInput
                                    className="w-48"
                                    value={state.targetId}
                                    onValueChange={(targetId) => {
                                        set({ targetId })
                                    }}
                                    debounceMs={300}
                                />
                            </Field>
                            <Field
                                label="Kind of change"
                                hint="Applies to loaded rows."
                            >
                                <div className="w-44">
                                    <Select
                                        value={state.group}
                                        onValueChange={(group) => {
                                            const next = ACTION_GROUPS.find(
                                                (entry) => entry === group
                                            )
                                            if (next !== undefined)
                                                set({ group: next })
                                        }}
                                        options={ACTION_GROUPS.map((group) => ({
                                            value: group,
                                            label: ACTION_GROUP_LABEL[group],
                                        }))}
                                    />
                                </div>
                            </Field>
                            <Field
                                label="Resource"
                                hint="Applies to loaded rows."
                            >
                                <div className="w-44">
                                    <Select
                                        value={state.resource}
                                        onValueChange={(resource) => {
                                            const next = RESOURCE_TYPES.find(
                                                (entry) => entry === resource
                                            )
                                            if (next !== undefined)
                                                set({ resource: next })
                                        }}
                                        options={RESOURCE_TYPES.map(
                                            (resource) => ({
                                                value: resource,
                                                label: RESOURCE_LABEL[resource],
                                            })
                                        )}
                                    />
                                </div>
                            </Field>
                        </div>
                        <div className="flex flex-wrap items-end gap-3">
                            <Field
                                label="Outcome"
                                group
                                hint="Applies to loaded rows."
                            >
                                <SegmentedControl
                                    aria-label="Outcome"
                                    value={state.outcome}
                                    onValueChange={(outcome) => {
                                        const next = OUTCOMES.find(
                                            (entry) => entry === outcome
                                        )
                                        if (next !== undefined)
                                            set({ outcome: next })
                                    }}
                                    options={[
                                        { value: 'all', label: 'All' },
                                        { value: 'success', label: 'Done' },
                                        { value: 'refused', label: 'Refused' },
                                    ]}
                                />
                            </Field>
                            <Field
                                label="Date range"
                                group
                                hint="Applies to loaded rows."
                            >
                                <SegmentedControl
                                    aria-label="Date range"
                                    value={state.range}
                                    onValueChange={(range) => {
                                        const next = RANGES.find(
                                            (entry) => entry === range
                                        )
                                        if (next !== undefined)
                                            set({ range: next })
                                    }}
                                    options={RANGES.map((range) => ({
                                        value: range,
                                        label: RANGE_LABEL[range],
                                    }))}
                                />
                            </Field>
                            {state.range === 'custom' ? (
                                <>
                                    <Field label="From">
                                        <TextInput
                                            type="date"
                                            className="w-40"
                                            value={state.from}
                                            {...(state.to === ''
                                                ? {}
                                                : { max: state.to })}
                                            onChange={(event) => {
                                                set({
                                                    from: event.target.value,
                                                })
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
                                </>
                            ) : null}
                            <div className="ml-auto flex flex-wrap items-center gap-2">
                                <Popover>
                                    <PopoverTrigger asChild>
                                        <Button>
                                            Saved filters
                                            {saved.length > 0
                                                ? ` (${String(saved.length)})`
                                                : ''}
                                        </Button>
                                    </PopoverTrigger>
                                    <PopoverContent
                                        align="end"
                                        className="w-80"
                                    >
                                        <div className="space-y-3">
                                            {saved.length === 0 ? (
                                                <p className="text-muted-foreground text-sm">
                                                    Nothing saved yet. Set the
                                                    filters, name them and save:
                                                    they stay in this browser.
                                                </p>
                                            ) : (
                                                <ul className="space-y-1">
                                                    {saved.map((entry) => (
                                                        <li
                                                            key={entry.name}
                                                            className="flex items-center justify-between gap-2"
                                                        >
                                                            <Button
                                                                variant="quiet"
                                                                size="sm"
                                                                className="min-w-0 flex-1 justify-start"
                                                                onClick={() => {
                                                                    set({
                                                                        ...entry.values,
                                                                    })
                                                                }}
                                                            >
                                                                <span className="truncate">
                                                                    {entry.name}
                                                                </span>
                                                            </Button>
                                                            <IconButton
                                                                aria-label={`Delete the saved filter ${entry.name}`}
                                                                size="sm"
                                                                variant="quiet"
                                                                onClick={() => {
                                                                    removeSaved(
                                                                        entry.name
                                                                    )
                                                                }}
                                                            >
                                                                <X aria-hidden="true" />
                                                            </IconButton>
                                                        </li>
                                                    ))}
                                                </ul>
                                            )}
                                            <form
                                                className="space-y-2"
                                                onSubmit={(event) => {
                                                    event.preventDefault()
                                                    saveCurrent()
                                                }}
                                            >
                                                <Field label="Name for the current filters">
                                                    <TextInput
                                                        value={savedName}
                                                        maxLength={40}
                                                        autoComplete="off"
                                                        onChange={(event) => {
                                                            setSavedName(
                                                                event.target
                                                                    .value
                                                            )
                                                        }}
                                                    />
                                                </Field>
                                                <Button
                                                    type="submit"
                                                    variant="secondary"
                                                    disabled={
                                                        savedName.trim() ===
                                                            '' || !filtered
                                                    }
                                                >
                                                    Save current filters
                                                </Button>
                                                {!filtered ? (
                                                    <p className="text-muted-foreground text-xs">
                                                        Set at least one filter
                                                        to save it.
                                                    </p>
                                                ) : null}
                                            </form>
                                        </div>
                                    </PopoverContent>
                                </Popover>
                                {caps.can('audit:export') ? (
                                    <DropdownMenu>
                                        <DropdownMenuTrigger asChild>
                                            <Button loading={exporter.pending}>
                                                Export
                                            </Button>
                                        </DropdownMenuTrigger>
                                        <DropdownMenuContent align="end">
                                            <DropdownMenuItem
                                                disabled={
                                                    !csvFromServer &&
                                                    exportRows.length === 0
                                                }
                                                onSelect={() => {
                                                    if (csvFromServer) {
                                                        exporter.mutate({
                                                            action: state.action,
                                                            actorId:
                                                                state.actorId,
                                                            targetId:
                                                                state.targetId,
                                                        })
                                                    } else {
                                                        download(
                                                            auditToCsv(
                                                                exportRows,
                                                                names.directory
                                                            ),
                                                            exportFilename(
                                                                new Date(),
                                                                'csv'
                                                            ),
                                                            'text/csv;charset=utf-8'
                                                        )
                                                    }
                                                }}
                                            >
                                                {csvLabel}
                                            </DropdownMenuItem>
                                            <DropdownMenuItem
                                                disabled={
                                                    exportRows.length === 0
                                                }
                                                onSelect={() => {
                                                    download(
                                                        auditToJson(
                                                            exportRows,
                                                            names.directory
                                                        ),
                                                        exportFilename(
                                                            new Date(),
                                                            'json'
                                                        ),
                                                        'application/json;charset=utf-8'
                                                    )
                                                }}
                                            >
                                                {`JSON, the ${String(exportRows.length)} events shown`}
                                            </DropdownMenuItem>
                                        </DropdownMenuContent>
                                    </DropdownMenu>
                                ) : null}
                            </div>
                        </div>
                        {viewFiltered ? (
                            <p className="text-muted-foreground text-sm">
                                Kind, resource, outcome and date filter the
                                events loaded so far ({String(loaded.length)}).
                                Load older events to search further back.
                            </p>
                        ) : null}
                        {names.failed ? (
                            <p className="text-muted-foreground text-sm">
                                People could not be listed, so actors show as
                                the log recorded them.
                            </p>
                        ) : names.partial ? (
                            <p className="text-muted-foreground text-sm">
                                Only the first 100 people could be named; later
                                accounts show as recorded.
                            </p>
                        ) : null}
                    </div>
                }
                loading={query.isPending}
                error={
                    query.isError && loaded.length === 0 ? (
                        <ReadError
                            what="the audit log"
                            onRetry={() => void query.refetch()}
                        />
                    ) : undefined
                }
                empty={
                    filtered ? (
                        <EmptyState
                            title="No recorded event matches"
                            hint={
                                query.hasNextPage && viewFiltered
                                    ? 'Nothing in the loaded events matches. Load older events, or widen the filters.'
                                    : 'Change the filters to widen the search.'
                            }
                            action={
                                <div className="flex flex-wrap justify-center gap-2">
                                    <Button onClick={reset}>
                                        Clear filters
                                    </Button>
                                    {query.hasNextPage ? (
                                        <Button
                                            loading={query.isFetchingNextPage}
                                            onClick={() =>
                                                void query.fetchNextPage()
                                            }
                                        >
                                            Load older events
                                        </Button>
                                    ) : null}
                                </div>
                            }
                        />
                    ) : (
                        <EmptyState
                            title="Nothing recorded yet"
                            hint="Sign-ins, role changes, invitations and key changes appear here as they happen."
                        />
                    )
                }
                footer={
                    query.hasNextPage ? (
                        <div className="flex justify-center px-4 py-3">
                            <Button
                                loading={query.isFetchingNextPage}
                                onClick={() => void query.fetchNextPage()}
                            >
                                Load older events
                            </Button>
                        </div>
                    ) : rows.length > 0 ? (
                        <p className="text-muted-foreground px-4 py-3">
                            That is every recorded event for these filters.
                        </p>
                    ) : undefined
                }
            />
            <Sheet
                open={open !== null}
                onOpenChange={(next) => {
                    if (!next) setOpen(null)
                }}
            >
                <SheetContent
                    title="Audit event"
                    description={open?.sentence}
                    size="lg"
                    footer={
                        <SheetClose asChild>
                            <Button>Close</Button>
                        </SheetClose>
                    }
                >
                    {open === null ? null : (
                        <div className="space-y-6">
                            <KeyValueList
                                items={[
                                    {
                                        label: 'Who',
                                        value: (
                                            <span className="flex flex-wrap items-center gap-2">
                                                <ActorLabelView
                                                    view={names.resolve(
                                                        open.actor
                                                    )}
                                                    showEmail
                                                />
                                                {open.actor.id ===
                                                null ? null : (
                                                    <MonoId
                                                        value={open.actor.id}
                                                        short
                                                    />
                                                )}
                                            </span>
                                        ),
                                    },
                                    {
                                        label: 'When',
                                        value: (
                                            <Time
                                                value={open.createdAt}
                                                mode="absolute"
                                            />
                                        ),
                                    },
                                    {
                                        label: 'Result',
                                        value:
                                            open.result === 'success' ? (
                                                <StatusMark
                                                    tone="live"
                                                    word="Done"
                                                />
                                            ) : (
                                                <StatusMark
                                                    tone="fault"
                                                    word="Refused"
                                                />
                                            ),
                                    },
                                    {
                                        label: 'Action',
                                        value: open.action,
                                        mono: true,
                                    },
                                    {
                                        label: 'Target',
                                        value: (() => {
                                            const target = names.resolveTarget(
                                                open.targetId
                                            )
                                            return target === null ||
                                                open.targetId ===
                                                    null ? undefined : (
                                                <span className="flex flex-wrap items-center gap-2">
                                                    <ActorLabelView
                                                        view={target}
                                                        showEmail
                                                    />
                                                    <MonoId
                                                        value={open.targetId}
                                                        short
                                                    />
                                                </span>
                                            )
                                        })(),
                                    },
                                    {
                                        label: 'Address',
                                        value: open.ip ?? undefined,
                                    },
                                    {
                                        label: 'Client',
                                        value: open.userAgent ?? undefined,
                                    },
                                ]}
                            />
                            {open.detail.length === 0 ? null : (
                                <section
                                    className="space-y-2"
                                    aria-labelledby="audit-recorded-detail"
                                >
                                    <h3
                                        id="audit-recorded-detail"
                                        className="font-medium"
                                    >
                                        Recorded detail (
                                        {String(open.detail.length)})
                                    </h3>
                                    <KeyValueList
                                        items={open.detail.map((entry) => ({
                                            label:
                                                DETAIL_LABEL[entry.key] ??
                                                entry.key,
                                            value: entry.redacted ? (
                                                <Badge>Redacted</Badge>
                                            ) : (
                                                detailValue(
                                                    entry.key,
                                                    entry.value,
                                                    names.directory
                                                )
                                            ),
                                            mono:
                                                !entry.redacted &&
                                                (entry.key.endsWith('Id') ||
                                                    entry.key === 'path'),
                                        }))}
                                    />
                                    <p className="text-muted-foreground text-xs">
                                        A redacted value is deliberately not
                                        shown, even to a reader with audit:read.
                                    </p>
                                </section>
                            )}
                        </div>
                    )}
                </SheetContent>
            </Sheet>
        </>
    )
}
