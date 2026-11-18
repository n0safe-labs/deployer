'use client'

import { Plus } from 'lucide-react'
import { useState } from 'react'

import { Badge } from '@n0safe-labs/ui/components/shadcn/badge'
import { Button } from '@n0safe-labs/ui/components/shadcn/button'

import { EmptyState } from '@/components/dashboard'
import { DataTableShell } from '@/components/data-table/DataTableShell'
import { ConfirmDestructive } from '@/components/forms'
import {
    useCloudflareCheckRecord,
    useCloudflareDeleteRecord,
} from '@/domains/dns-providers/hooks'
import { formatDurationSeconds } from '@/lib/format'

import { CopyButton } from '../../_components/copy-button'

import { isEditableType, RecordForm } from './record-form'
import { RecordStateWord, type RecordState } from './record-state'

/** The record fields this surface reads; the contract adds nothing else. */
export interface ZoneRecordRow {
    id: string
    type: string
    name: string
    content: string
    ttl: number
    proxied?: boolean
}

function messageOf(error: unknown): string {
    return error instanceof Error && error.message
        ? error.message
        : 'The check could not run.'
}

/**
 * A record's state, as far as anything here can know it: `unchecked` until the
 * row's Check reads it back from the provider, then `synced` (present, same
 * content), `failed` (missing or different) — never a guess.
 */
function RecordCheckCell({
    providerId,
    zoneId,
    record,
}: {
    providerId: string
    zoneId: string
    record: ZoneRecordRow
}) {
    const check = useCloudflareCheckRecord()
    const [result, setResult] = useState<{
        state: RecordState
        detail: string
    } | null>(null)

    function run() {
        check.mutate(
            {
                params: { providerId, zoneId },
                query: {
                    recordName: record.name,
                    recordContent: record.content,
                },
            },
            {
                onSuccess: (checked) => {
                    if (!checked.exists) {
                        setResult({
                            state: 'failed',
                            detail: 'No record with this name exists.',
                        })
                        return
                    }
                    if (checked.matchContent === false) {
                        setResult({
                            state: 'failed',
                            detail: 'The name resolves, but the content differs.',
                        })
                        return
                    }
                    setResult({
                        state: 'synced',
                        detail: `${String(checked.records.length)} record${checked.records.length === 1 ? '' : 's'} at this name.`,
                    })
                },
                onError: (error) => {
                    setResult({
                        state: 'unchecked',
                        detail: `Check failed — ${messageOf(error)}`,
                    })
                },
            }
        )
    }

    return (
        <div className="flex flex-col items-start gap-1">
            <RecordStateWord
                state={result?.state ?? 'unchecked'}
                detail={result?.detail ?? 'Not read back from the provider.'}
            />
            <Button
                size="sm"
                variant="ghost"
                className="h-auto px-0 text-xs"
                disabled={check.isPending}
                aria-label={`Check ${record.type} ${record.name}`}
                onClick={run}
            >
                {check.isPending ? 'Checking…' : 'Check'}
            </Button>
        </div>
    )
}

function DeleteRecordButton({
    providerId,
    zoneId,
    record,
}: {
    providerId: string
    zoneId: string
    record: ZoneRecordRow
}) {
    const remove = useCloudflareDeleteRecord()
    const [open, setOpen] = useState(false)
    const label = `${record.type} ${record.name}`

    return (
        <>
            <Button
                size="sm"
                variant="ghost"
                onClick={() => {
                    setOpen(true)
                }}
            >
                Delete
            </Button>
            <ConfirmDestructive
                level="typed"
                typedValue={label}
                open={open}
                onOpenChange={setOpen}
                title={`Delete the ${record.type} record for ${record.name}`}
                objectName={label}
                confirmLabel="Delete record"
                consequence={
                    <span>
                        the name stops resolving through this zone. Any service
                        that relies on <code className="font-mono">{record.name}</code>{' '}
                        loses that route. Nothing is recreated afterwards.
                    </span>
                }
                pending={remove.isPending}
                onConfirm={async () => {
                    await remove.mutateAsync({
                        params: { providerId, zoneId, id: record.id },
                    })
                }}
            />
        </>
    )
}

/**
 * The records of one zone: six columns, the state read only when asked, edit in
 * place under the row, and delete behind a typed confirm naming `type name`.
 * The editor is inline — a record is an object, not a decision dialog.
 */
export function ZoneRecords({
    providerId,
    zoneId,
    zoneName,
    records,
    total,
    page,
    pageSize,
    isLoading,
    isFetching,
    error,
    onRetry,
    onPageChange,
    canWrite,
    filterActive,
    onClearFilters,
}: {
    providerId: string
    zoneId: string
    zoneName: string
    records: readonly ZoneRecordRow[]
    total: number
    page: number
    pageSize: number
    isLoading: boolean
    isFetching: boolean
    error: unknown
    onRetry: () => void
    onPageChange: (page: number) => void
    canWrite: boolean
    filterActive: boolean
    onClearFilters: () => void
}) {
    const [creating, setCreating] = useState(false)
    const [editingId, setEditingId] = useState<string | null>(null)

    return (
        <div className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-muted-foreground text-sm">
                    Records in <code className="font-mono">{zoneName}</code>
                </p>
                <Button
                    size="sm"
                    variant="outline"
                    disabled={!canWrite || creating}
                    aria-describedby={
                        canWrite ? undefined : 'record-write-denied'
                    }
                    onClick={() => {
                        setEditingId(null)
                        setCreating(true)
                    }}
                >
                    <Plus className="mr-1.5 size-3.5" aria-hidden />
                    New record
                </Button>
                {canWrite ? null : (
                    <p
                        id="record-write-denied"
                        className="text-muted-foreground text-xs"
                    >
                        Editing records needs the dns.provider:write capability.
                    </p>
                )}
            </div>

            {creating ? (
                <RecordForm
                    providerId={providerId}
                    zoneId={zoneId}
                    zoneName={zoneName}
                    onClose={() => {
                        setCreating(false)
                    }}
                />
            ) : null}

            <DataTableShell
                label={`Records in ${zoneName}`}
                caption={`DNS records in the zone ${zoneName}`}
                rows={records}
                rowKey={(record) => record.id}
                mobileFamily="B"
                isLoading={isLoading}
                isFetching={isFetching}
                error={error}
                onRetry={onRetry}
                pager={{ page, pageSize, total, onPageChange }}
                filtered={{
                    active: filterActive,
                    onClear: onClearFilters,
                }}
                empty={
                    <EmptyState
                        title="No record in this zone"
                        reason="Create the record a lane or service needs, or check that the provider token can see this zone."
                        action={{
                            label: 'Add a record',
                            can: canWrite,
                            onClick: () => {
                                setCreating(true)
                            },
                        }}
                    />
                }
                subRow={(record) =>
                    editingId === record.id && isEditableType(record.type) ? (
                        <RecordForm
                            providerId={providerId}
                            zoneId={zoneId}
                            zoneName={zoneName}
                            record={record}
                            onClose={() => {
                                setEditingId(null)
                            }}
                        />
                    ) : null
                }
                rowActions={
                    canWrite
                        ? (record) => {
                              if (!isEditableType(record.type)) {
                                  return (
                                      <span className="text-muted-foreground text-xs">
                                          A {record.type} record is not editable
                                          here
                                      </span>
                                  )
                              }
                              return (
                                  <div className="flex items-center justify-end gap-1">
                                      <Button
                                          size="sm"
                                          variant="ghost"
                                          aria-expanded={
                                              editingId === record.id
                                          }
                                          onClick={() => {
                                              setCreating(false)
                                              setEditingId((current) =>
                                                  current === record.id
                                                      ? null
                                                      : record.id
                                              )
                                          }}
                                      >
                                          Edit
                                      </Button>
                                      <DeleteRecordButton
                                          providerId={providerId}
                                          zoneId={zoneId}
                                          record={record}
                                      />
                                  </div>
                              )
                          }
                        : undefined
                }
                columns={[
                    {
                        id: 'name',
                        header: 'Name',
                        priority: 1,
                        cell: (record) => (
                            <span className="inline-flex items-center gap-1">
                                <code className="font-mono text-xs">
                                    {record.name}
                                </code>
                                <CopyButton
                                    value={record.name}
                                    label={`Copy ${record.name}`}
                                />
                            </span>
                        ),
                    },
                    {
                        id: 'type',
                        header: 'Type',
                        priority: 2,
                        cell: (record) => (
                            <Badge variant="outline">{record.type}</Badge>
                        ),
                    },
                    {
                        id: 'content',
                        header: 'Content',
                        priority: 3,
                        cell: (record) => (
                            <span className="inline-flex items-center gap-1">
                                <code className="font-mono text-xs break-all">
                                    {record.content}
                                </code>
                                <CopyButton
                                    value={record.content}
                                    label={`Copy ${record.content}`}
                                />
                            </span>
                        ),
                    },
                    {
                        id: 'ttl',
                        header: 'TTL',
                        priority: 4,
                        align: 'end',
                        cell: (record) => (
                            <span className="tabular-nums">
                                {record.ttl === 1
                                    ? 'Auto'
                                    : formatDurationSeconds(record.ttl)}
                            </span>
                        ),
                    },
                    {
                        id: 'proxy',
                        header: 'Proxy',
                        priority: 5,
                        cell: (record) =>
                            record.proxied === undefined ? (
                                <span className="text-muted-foreground">—</span>
                            ) : record.proxied ? (
                                'Proxied'
                            ) : (
                                'DNS only'
                            ),
                    },
                    {
                        id: 'state',
                        header: 'State',
                        priority: 6,
                        cell: (record) => (
                            <RecordCheckCell
                                providerId={providerId}
                                zoneId={zoneId}
                                record={record}
                            />
                        ),
                    },
                ]}
            />
        </div>
    )
}
