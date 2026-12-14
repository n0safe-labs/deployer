'use client'

import { useState } from 'react'

import type { NetworkDnsRecord } from '@deployer/bff-contracts'
import {
    Badge,
    Button,
    Checkbox,
    ConfirmDialog,
    DataTable,
    DropdownMenu,
    DropdownMenuContent,
    DropdownMenuItem,
    DropdownMenuLabel,
    DropdownMenuSeparator,
    DropdownMenuTrigger,
    EmptyState,
    InlineAlert,
    Pagination,
    Panel,
    ReadError,
    SearchInput,
    StatusMark,
    notify,
    type DataTableColumn,
} from '@deployer/ui/dashboard'

import { param } from '@/lib/url-state/search-params/search-params'
import { useUrlState } from '@/lib/url-state/use-search-param'

import { useBulkRemoveDnsRecords, useRemoveDnsRecord } from '../../hooks'
import { RECORD_TYPES, ttlLabel } from '../../core/records'

import { BulkProxySheet } from '../sheets/bulk-proxy-sheet'
import { downloadText } from '../models/download'
import {
    EXPORT_FORMATS,
    buildExport,
    type ExportFormat,
} from '../models/export-format'
import { HostnameTestSheet } from '../sheets/hostname-test-sheet'
import { ImportSheet } from '../import/import-sheet'
import { RecordSheet } from '../sheets/record-sheet'
import { useAllZoneRecords, usePlatformNetwork } from '../hooks/use-zones'
import {
    RECORD_TYPE_FILTERS,
    bulkConfirmPhrase,
    filterRecords,
    laneUsing,
    readOnlyTypes,
    supportsProxy,
} from '../models/zone-model'

/** Records shown at once; the whole zone is read once, then this pages through it in the browser. */
const PAGE_SIZE = 100

/** The records' address: type filter, search text, page, and "only what the platform uses". */
const RECORDS_URL = {
    type: param.oneOf(RECORD_TYPE_FILTERS, 'any'),
    q: param.string(),
    lane: param.bool(),
    page: param.int(1, { min: 1 }),
}

type Edit =
    { kind: 'create' } | { kind: 'edit'; record: NetworkDnsRecord } | null

const LANE_WORD = { public: 'public lane', private: 'private lane' } as const

/** Names of the first few records, for a confirmation that lists what it removes. */
const LISTED = 8

/**
 * The records of one zone: the whole zone is read once, then filtered, searched and paged in the
 * browser, so a search covers every record. Add, edit, delete, import, export, turn the proxy on or
 * off for a selection, and test a name. Records the platform cannot edit (MX, SRV, CAA and the rest)
 * are listed and marked, never offered an action.
 */
export function RecordsPanel({
    providerId,
    zoneId,
    zoneName,
    providerLabel,
}: {
    providerId: string
    zoneId: string
    zoneName: string
    providerLabel: string
}) {
    const { state, set } = useUrlState(RECORDS_URL, { resetKeys: ['page'] })
    const typeFilter = RECORD_TYPES.find((type) => type === state.type)
    const all = useAllZoneRecords(providerId, zoneId)
    const platform = usePlatformNetwork()
    const remove = useRemoveDnsRecord()
    const bulk = useBulkRemoveDnsRecords()
    const [edit, setEdit] = useState<Edit>(null)
    const [importing, setImporting] = useState(false)
    const [removing, setRemoving] = useState<NetworkDnsRecord | null>(null)
    const [testing, setTesting] = useState<NetworkDnsRecord | null>(null)
    const [proxy, setProxy] = useState<boolean | null>(null)
    const [selected, setSelected] = useState<ReadonlySet<string>>(new Set())
    const [bulkOpen, setBulkOpen] = useState(false)

    const data = all.data
    const records = data?.records ?? []
    const unread = data === undefined ? false : !data.complete
    const retry = () => {
        void all.refetch()
    }
    const clearSelection = () => {
        setSelected(new Set())
    }

    const laneOf = (record: NetworkDnsRecord) =>
        laneUsing(record, platform.laneRecords)
    const counts = new Map<string, number>()
    for (const record of records)
        counts.set(record.type, (counts.get(record.type) ?? 0) + 1)

    const byType =
        typeFilter === undefined
            ? records
            : records.filter((record) => record.type === typeFilter)
    const byLane = state.lane
        ? byType.filter((record) => laneOf(record) !== null)
        : byType
    const filtered = filterRecords(byLane, state.q)
    const pageRows = filtered.slice(
        (state.page - 1) * PAGE_SIZE,
        state.page * PAGE_SIZE
    )
    const filtering =
        state.q.trim() !== '' || typeFilter !== undefined || state.lane

    const readOnly = readOnlyTypes(records)
    const chosen = records.filter((record) => selected.has(record.id))
    const chosenUsedByLanes = chosen.filter(
        (record) => laneOf(record) !== null
    ).length
    const proxyable = chosen.filter((record) => {
        const type = RECORD_TYPES.find((entry) => entry === record.type)
        return type !== undefined && supportsProxy(type)
    })
    const removingLane = removing === null ? null : laneOf(removing)
    const phrase = bulkConfirmPhrase(selected.size)

    const exportPage = (format: ExportFormat) => {
        const file = buildExport(format, zoneName, pageRows)
        downloadText(file.fileName, file.mime, file.text)
        notify.success(
            `Exported ${String(pageRows.length)} ${pageRows.length === 1 ? 'record' : 'records'} to ${file.fileName}`
        )
    }
    const exportAll = (format: ExportFormat) => {
        if (data === undefined) return
        const file = buildExport(format, zoneName, records)
        downloadText(file.fileName, file.mime, file.text)
        if (data.complete) {
            notify.success(
                `Exported ${String(records.length)} ${records.length === 1 ? 'record' : 'records'} to ${file.fileName}`
            )
        } else {
            notify.info(
                `Exported ${String(records.length)} of ${String(data.total)} records`,
                `The file holds what was read. ${data.failure ?? 'The provider lists more records than were read.'}`
            )
        }
    }

    const columns: DataTableColumn<NetworkDnsRecord>[] = [
        {
            id: 'record',
            header: 'Record',
            primary: true,
            cell: (record) => {
                const lane = laneOf(record)
                return (
                    <div className="space-y-1">
                        <div className="flex flex-wrap items-baseline gap-x-2 gap-y-1">
                            <span className="border-border inline-flex h-6 min-w-12 items-center justify-center rounded-md border px-1.5 font-mono text-xs">
                                {record.type}
                            </span>
                            <span className="font-mono text-sm break-all">
                                {record.name}
                            </span>
                        </div>
                        {record.editable && lane === null ? null : (
                            <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs font-normal">
                                {record.editable ? null : (
                                    <span className="text-muted-foreground">
                                        Managed elsewhere
                                    </span>
                                )}
                                {lane === null ? null : (
                                    <Badge>{`Used by the ${LANE_WORD[lane]}`}</Badge>
                                )}
                            </div>
                        )}
                        <div className="space-y-1 text-sm font-normal md:hidden">
                            <p className="font-mono break-all">
                                {record.content}
                            </p>
                            <p className="text-muted-foreground flex flex-wrap items-center gap-x-3">
                                <ProxyMark proxied={record.proxied} />
                                <span>{`TTL ${ttlLabel(record.ttl)}`}</span>
                            </p>
                        </div>
                    </div>
                )
            },
        },
        {
            id: 'content',
            header: 'Value',
            hideBelow: 'md',
            cell: (record) => (
                <span className="font-mono text-sm break-all">
                    {record.content}
                </span>
            ),
        },
        {
            id: 'proxied',
            header: 'Proxy',
            hideBelow: 'md',
            cell: (record) => <ProxyMark proxied={record.proxied} />,
        },
        {
            id: 'ttl',
            header: 'TTL',
            align: 'end',
            hideBelow: 'md',
            cell: (record) => ttlLabel(record.ttl),
        },
    ]

    return (
        <>
            <Panel
                title="Records"
                meta={data === undefined ? undefined : String(data.total)}
                actions={
                    <div className="flex flex-wrap items-center gap-2">
                        <Button
                            variant="primary"
                            size="sm"
                            onClick={() => {
                                setEdit({ kind: 'create' })
                            }}
                        >
                            Add a record
                        </Button>
                        <Button
                            size="sm"
                            onClick={() => {
                                setImporting(true)
                            }}
                        >
                            Import
                        </Button>
                        <DropdownMenu>
                            <DropdownMenuTrigger asChild>
                                <Button size="sm">Export</Button>
                            </DropdownMenuTrigger>
                            <DropdownMenuContent>
                                <DropdownMenuLabel>This view</DropdownMenuLabel>
                                {EXPORT_FORMATS.map((entry) => (
                                    <DropdownMenuItem
                                        key={entry.format}
                                        onSelect={() => {
                                            exportPage(entry.format)
                                        }}
                                    >
                                        {entry.label}
                                    </DropdownMenuItem>
                                ))}
                                <DropdownMenuSeparator />
                                <DropdownMenuLabel>
                                    {data === undefined
                                        ? all.isError
                                            ? 'All records could not be read'
                                            : 'Reading all records…'
                                        : data.complete
                                          ? `All ${String(records.length)} records`
                                          : `All records (${String(records.length)} of ${String(data.total)} read)`}
                                </DropdownMenuLabel>
                                {EXPORT_FORMATS.map((entry) => (
                                    <DropdownMenuItem
                                        key={entry.format}
                                        disabled={data === undefined}
                                        onSelect={() => {
                                            exportAll(entry.format)
                                        }}
                                    >
                                        {entry.label}
                                    </DropdownMenuItem>
                                ))}
                            </DropdownMenuContent>
                        </DropdownMenu>
                    </div>
                }
            >
                {unread ? (
                    <div className="px-4 pt-4">
                        <InlineAlert
                            tone="warn"
                            title="Only part of the zone was read"
                            action={
                                <Button size="sm" onClick={retry}>
                                    Try again
                                </Button>
                            }
                        >
                            {`${data?.failure ?? 'The provider lists more records than were read.'} The table, the search and the export use what was read; import waits for the whole zone.`}
                        </InlineAlert>
                    </div>
                ) : null}
                <DataTable<NetworkDnsRecord>
                    caption={`DNS records in ${zoneName}`}
                    rows={pageRows}
                    getRowId={(record) => record.id}
                    columns={columns}
                    maxHeight="none"
                    minWidth={480}
                    selection={{
                        selected,
                        onSelectedChange: (next) => {
                            setSelected(next)
                        },
                        rowLabel: (record) =>
                            `Select ${record.type} ${record.name}`,
                        isSelectable: (record) => record.editable,
                    }}
                    bulkActions={
                        <div className="flex flex-wrap items-center gap-2">
                            {proxyable.length === 0 ? (
                                <span className="text-muted-foreground text-sm">
                                    {chosen.length === 0
                                        ? 'Nothing selected'
                                        : 'The chosen records have no proxy setting'}
                                </span>
                            ) : (
                                <>
                                    <Button
                                        size="sm"
                                        onClick={() => {
                                            setProxy(true)
                                        }}
                                    >
                                        {`Proxy on (${String(proxyable.length)})`}
                                    </Button>
                                    <Button
                                        size="sm"
                                        onClick={() => {
                                            setProxy(false)
                                        }}
                                    >
                                        {`Proxy off (${String(proxyable.length)})`}
                                    </Button>
                                </>
                            )}
                            <Button
                                size="sm"
                                variant="danger"
                                onClick={() => {
                                    setBulkOpen(true)
                                }}
                            >
                                {`Delete ${String(selected.size)} selected`}
                            </Button>
                        </div>
                    }
                    rowActions={(record) =>
                        record.editable
                            ? [
                                  {
                                      label: 'Edit the record',
                                      onSelect: () => {
                                          setEdit({ kind: 'edit', record })
                                      },
                                  },
                                  {
                                      label: 'Test this name',
                                      onSelect: () => {
                                          setTesting(record)
                                      },
                                  },
                                  {
                                      label: 'Delete the record',
                                      tone: 'danger',
                                      separatorBefore: true,
                                      onSelect: () => {
                                          setRemoving(record)
                                      },
                                  },
                              ]
                            : []
                    }
                    rowActionsLabel={(record) =>
                        `Actions for ${record.type} ${record.name}`
                    }
                    toolbar={
                        <div className="flex flex-wrap items-center gap-3">
                            <SearchInput
                                className="max-w-xs"
                                aria-label="Search records by name or value"
                                placeholder="Search the whole zone"
                                value={state.q}
                                onValueChange={(q) => {
                                    clearSelection()
                                    set({ q })
                                }}
                                debounceMs={200}
                            />
                            <div
                                className="flex flex-wrap items-center gap-1.5"
                                role="group"
                                aria-label="Record type"
                            >
                                {RECORD_TYPE_FILTERS.map((type) => {
                                    const active = state.type === type
                                    const count =
                                        type === 'any'
                                            ? records.length
                                            : (counts.get(type) ?? 0)
                                    return (
                                        <button
                                            key={type}
                                            type="button"
                                            aria-pressed={active}
                                            onClick={() => {
                                                clearSelection()
                                                set({ type })
                                            }}
                                            className={
                                                active
                                                    ? 'bg-foreground text-background inline-flex h-7 items-center gap-1.5 rounded-md px-2 text-sm font-medium'
                                                    : 'border-border text-muted-foreground hover:text-foreground inline-flex h-7 items-center gap-1.5 rounded-md border px-2 text-sm'
                                            }
                                        >
                                            {type === 'any' ? 'Any type' : type}
                                            <span
                                                className={
                                                    active
                                                        ? 'opacity-80'
                                                        : 'text-muted-foreground'
                                                }
                                            >
                                                {String(count)}
                                            </span>
                                        </button>
                                    )
                                })}
                            </div>
                            <Checkbox
                                checked={state.lane}
                                onCheckedChange={(next) => {
                                    clearSelection()
                                    set({ lane: next })
                                }}
                                label="Only records the platform uses"
                            />
                        </div>
                    }
                    loading={all.isPending}
                    error={
                        all.isError && data === undefined ? (
                            <ReadError
                                what={`the records of ${zoneName}`}
                                onRetry={retry}
                            />
                        ) : undefined
                    }
                    empty={
                        filtering ? (
                            <EmptyState
                                title="No record matches"
                                hint="Clear the search, the type or the platform filter to see the others."
                                action={
                                    <Button
                                        onClick={() => {
                                            clearSelection()
                                            set({
                                                q: '',
                                                type: 'any',
                                                lane: false,
                                            })
                                        }}
                                    >
                                        Clear the filters
                                    </Button>
                                }
                            />
                        ) : (
                            <EmptyState
                                title="This zone has no records"
                                hint="Add the first record this zone should answer."
                                action={
                                    <Button
                                        variant="primary"
                                        onClick={() => {
                                            setEdit({ kind: 'create' })
                                        }}
                                    >
                                        Add a record
                                    </Button>
                                }
                            />
                        )
                    }
                    footer={
                        <>
                            {unread ? (
                                <p className="text-muted-foreground border-border border-b px-4 py-3 text-sm">
                                    Only {String(records.length)} of{' '}
                                    {String(data?.total ?? 0)} records were read
                                    {data?.failure === null ||
                                    data?.failure === undefined
                                        ? ''
                                        : `: ${data.failure}`}
                                    . The table, the search and the export use
                                    what was read; import waits for the whole
                                    zone.
                                </p>
                            ) : null}
                            {readOnly.length > 0 ? (
                                <p className="text-muted-foreground border-border border-b px-4 py-3 text-sm">
                                    {`Managed elsewhere: ${readOnly.join(', ')}. The platform edits A, AAAA, CNAME and TXT records only, so these are listed without actions.`}
                                </p>
                            ) : null}
                            <Pagination
                                offset={(state.page - 1) * PAGE_SIZE}
                                limit={PAGE_SIZE}
                                total={filtered.length}
                                limits={[PAGE_SIZE]}
                                onOffsetChange={(offset) => {
                                    clearSelection()
                                    set({
                                        page:
                                            Math.floor(offset / PAGE_SIZE) + 1,
                                    })
                                }}
                            />
                        </>
                    }
                />
            </Panel>

            {edit === null ? null : (
                <RecordSheet
                    key={edit.kind === 'edit' ? edit.record.id : 'new'}
                    providerId={providerId}
                    zoneId={zoneId}
                    zoneName={zoneName}
                    providerLabel={providerLabel}
                    record={edit.kind === 'edit' ? edit.record : null}
                    onClose={() => {
                        setEdit(null)
                    }}
                />
            )}

            {importing ? (
                <ImportSheet
                    providerId={providerId}
                    zoneId={zoneId}
                    zoneName={zoneName}
                    onClose={() => {
                        setImporting(false)
                    }}
                />
            ) : null}

            {testing === null ? null : (
                <HostnameTestSheet
                    record={testing}
                    onClose={() => {
                        setTesting(null)
                    }}
                />
            )}

            {proxy === null ? null : (
                <BulkProxySheet
                    providerId={providerId}
                    zoneId={zoneId}
                    zoneName={zoneName}
                    records={chosen}
                    proxied={proxy}
                    onClose={() => {
                        setProxy(null)
                        clearSelection()
                    }}
                />
            )}

            <ConfirmDialog
                open={removing !== null}
                onOpenChange={(open) => {
                    if (!open) setRemoving(null)
                }}
                title={`Delete ${removing?.type ?? ''} ${removing?.name ?? ''}?`}
                consequence={`The record is removed from ${zoneName} at the provider. Anything that resolves this name stops getting this answer.`}
                confirmLabel="Delete the record"
                pending={remove.pending}
                onConfirm={() =>
                    removing === null
                        ? undefined
                        : remove.mutateAsync({
                              providerId,
                              zoneId,
                              id: removing.id,
                          })
                }
            >
                {removingLane === null ? (
                    platform.readable ? null : (
                        <p>
                            The lanes could not be read, so it is not known
                            whether the platform uses this record.
                        </p>
                    )
                ) : (
                    <p className="text-foreground">
                        {`The platform’s ${LANE_WORD[removingLane]} uses this record. Deleting it takes that lane’s address offline until the record is written again.`}
                    </p>
                )}
            </ConfirmDialog>

            <ConfirmDialog
                open={bulkOpen}
                onOpenChange={setBulkOpen}
                title={`Delete ${String(selected.size)} records from ${zoneName}?`}
                consequence="Each selected record is removed at the provider, one request each. A record that cannot be deleted is named afterwards and the others stay deleted."
                confirmLabel={`Delete ${String(selected.size)} records`}
                {...(phrase === undefined ? {} : { confirmPhrase: phrase })}
                pending={bulk.pending}
                onConfirm={async () => {
                    await bulk.mutateAsync({
                        providerId,
                        zoneId,
                        records: chosen.map((record) => ({
                            id: record.id,
                            label: `${record.type} ${record.name}`,
                        })),
                    })
                    clearSelection()
                }}
            >
                <ul className="text-foreground space-y-0.5 font-mono text-sm">
                    {chosen.slice(0, LISTED).map((record) => (
                        <li key={record.id} className="break-all">
                            {`${record.type} ${record.name}`}
                        </li>
                    ))}
                    {chosen.length > LISTED ? (
                        <li className="text-muted-foreground font-sans">
                            {`and ${String(chosen.length - LISTED)} more`}
                        </li>
                    ) : null}
                </ul>
                {chosenUsedByLanes > 0 ? (
                    <p className="text-foreground">
                        {`${String(chosenUsedByLanes)} of them ${chosenUsedByLanes === 1 ? 'is' : 'are'} used by the platform’s lanes. Deleting them takes those addresses offline until the records are written again.`}
                    </p>
                ) : platform.readable ? null : (
                    <p>
                        The lanes could not be read, so it is not known whether
                        the platform uses any of them.
                    </p>
                )}
            </ConfirmDialog>
        </>
    )
}

/** Whether a record is proxied, in a word and a shape; a type with no proxy flag shows a dash. */
function ProxyMark({ proxied }: { proxied: boolean | null }) {
    if (proxied === null) {
        return (
            <span className="text-muted-foreground">
                <span aria-hidden>—</span>
                <span className="sr-only">This type has no proxy</span>
            </span>
        )
    }
    return (
        <StatusMark
            tone={proxied ? 'live' : 'idle'}
            word={proxied ? 'Proxied' : 'Not proxied'}
        />
    )
}
