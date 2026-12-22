'use client'

import { useState } from 'react'

import {
    Button,
    DataTable,
    EmptyState,
    InlineAlert,
    Panel,
    ReadError,
    StatusMark,
    Time,
    Tooltip,
    type ActionMenuItem,
} from '@deployer/ui/dashboard'

import { useCan } from '@/domains/access/hooks/use-can'
import { copy } from '@/domains/certificates/copy'
import {
    useAcmeHttp01Orders,
    useResumeAcmeHttp01Order,
    useRetryAcmeHttp01Order,
} from '@/domains/certificates/hooks'
import { acmeHttp01OrderRow } from '@/domains/certificates/models/acme-http01-orders'
import { useNow } from '@/lib/state/use-now'

import { AcmeHttp01CancelSheet } from './cancel-order-sheet'
import { AcmeHttp01OrderDetailSheet } from './order-detail-sheet'
import { AcmeHttp01StartSheet } from './start-order-sheet'

export function AcmeHttp01Section() {
    const canRead = useCan('edge:read')
    const canManage = useCan('edge:manage')
    const orders = useAcmeHttp01Orders({ limit: 100 }, canRead)
    const resume = useResumeAcmeHttp01Order()
    const retry = useRetryAcmeHttp01Order()
    const now = useNow()
    const [startOpen, setStartOpen] = useState(false)
    const [selectedId, setSelectedId] = useState<string | null>(null)
    const [cancelTarget, setCancelTarget] = useState<{
        id: string
        hostname: string
    } | null>(null)

    const rows = orders.orders.map((order) => acmeHttp01OrderRow(order, now))

    const openCancel = (id: string, hostname: string) => {
        setSelectedId(null)
        setCancelTarget({ id, hostname })
    }

    const rowActions = (row: (typeof rows)[number]): ActionMenuItem[] => {
        const actions: ActionMenuItem[] = [
            {
                label: copy.acmeHttp01.actions.view,
                onSelect: () => {
                    setSelectedId(row.id)
                },
            },
        ]
        if (canManage && row.canResume) {
            actions.push({
                label: copy.acmeHttp01.actions.resume,
                onSelect: () => {
                    // bffAcmeHttp01ResumeContract currently inherits create()'s
                    // required order body; the handler uses params only.
                    resume.mutate({
                        params: { id: row.id },
                    } as unknown as Parameters<typeof resume.mutate>[0])
                },
            })
        }
        if (canManage && row.canRetry) {
            actions.push({
                label: copy.acmeHttp01.actions.retry,
                onSelect: () => {
                    retry.mutate({ params: { id: row.id } })
                },
            })
        }
        if (canManage && row.canCancel) {
            actions.push({
                label: copy.acmeHttp01.actions.cancel,
                tone: 'danger',
                separatorBefore: true,
                onSelect: () => {
                    openCancel(row.id, row.hostname)
                },
            })
        }
        return actions
    }

    return (
        <>
            <Panel
                title={copy.acmeHttp01.title}
                meta={
                    orders.loaded && canRead
                        ? copy.acmeHttp01.count(rows.length)
                        : undefined
                }
                description={copy.acmeHttp01.description}
                actions={
                    <Button
                        variant="primary"
                        disabled={!canManage || !canRead}
                        onClick={() => {
                            setStartOpen(true)
                        }}
                    >
                        {copy.acmeHttp01.startButton}
                    </Button>
                }
            >
                {canRead && !canManage ? (
                    <div className="border-border border-b p-4">
                        <InlineAlert>
                            {copy.acmeHttp01.cannotManage}
                        </InlineAlert>
                    </div>
                ) : null}
                {orders.stale && canRead ? (
                    <div className="p-4">
                        <InlineAlert
                            tone="warn"
                            title={copy.reads.staleTitle}
                            action={
                                <Button size="sm" onClick={orders.refetch}>
                                    {copy.common.tryAgain}
                                </Button>
                            }
                        >
                            {copy.reads.staleMessage}
                        </InlineAlert>
                    </div>
                ) : null}
                {canRead ? (
                    <DataTable
                        caption={copy.acmeHttp01.caption}
                        rows={rows}
                        getRowId={(row) => row.id}
                        maxHeight="none"
                        minWidth={960}
                        loading={orders.isPending}
                        error={
                            orders.denied ? (
                                <InlineAlert
                                    title={copy.acmeHttp01.deniedReadTitle}
                                >
                                    {copy.acmeHttp01.deniedReadMessage}
                                </InlineAlert>
                            ) : orders.failed ? (
                                <ReadError
                                    what={copy.acmeHttp01.caption}
                                    onRetry={orders.refetch}
                                />
                            ) : undefined
                        }
                        empty={
                            <EmptyState
                                title={copy.acmeHttp01.emptyTitle}
                                hint={copy.acmeHttp01.emptyHint}
                                action={
                                    canManage ? (
                                        <Button
                                            onClick={() => {
                                                setStartOpen(true)
                                            }}
                                        >
                                            {copy.acmeHttp01.startButton}
                                        </Button>
                                    ) : undefined
                                }
                            />
                        }
                        rowActions={rowActions}
                        rowActionsLabel={(row) =>
                            copy.acmeHttp01.rowActionsLabel(row.hostname)
                        }
                        onRowClick={(row) => {
                            setSelectedId(row.id)
                        }}
                        columns={[
                            {
                                id: 'hostname',
                                header: copy.acmeHttp01.columns.hostname,
                                primary: true,
                                cell: (row) => (
                                    <span className="flex min-w-0 flex-col gap-0.5">
                                        <Button
                                            variant="quiet"
                                            size="sm"
                                            className="h-auto justify-start px-0 font-mono"
                                            onClick={() => {
                                                setSelectedId(row.id)
                                            }}
                                        >
                                            {row.hostname}
                                        </Button>
                                        <span className="text-muted-foreground truncate text-xs">
                                            {row.ownerLabel}
                                        </span>
                                    </span>
                                ),
                            },
                            {
                                id: 'status',
                                header: copy.acmeHttp01.columns.status,
                                cell: (row) => (
                                    <span className="flex min-w-0 flex-col gap-0.5">
                                        <StatusMark
                                            tone={row.statusTone}
                                            word={row.statusWord}
                                        />
                                        {row.refusal === null ? null : (
                                            <Tooltip content={row.refusal.hint}>
                                                <span
                                                    tabIndex={0}
                                                    className="text-destructive max-w-48 truncate text-xs"
                                                >
                                                    {row.refusal.word}
                                                </span>
                                            </Tooltip>
                                        )}
                                    </span>
                                ),
                            },
                            {
                                id: 'checkpoint',
                                header: copy.acmeHttp01.columns.checkpoint,
                                hideBelow: 'md',
                                cell: (row) => (
                                    <span className="flex min-w-0 flex-col gap-0.5">
                                        <span className="truncate text-sm">
                                            {row.checkpointWord}
                                        </span>
                                        <span className="text-muted-foreground font-mono text-xs">
                                            {row.timing.checkpoint}
                                        </span>
                                    </span>
                                ),
                            },
                            {
                                id: 'timing',
                                header: copy.acmeHttp01.columns.timing,
                                cell: (row) => (
                                    <span className="flex min-w-0 flex-col gap-1">
                                        <span className="flex flex-wrap items-center gap-1.5">
                                            <StatusMark
                                                tone={row.expiry.tone}
                                                word={row.expiry.word}
                                            />
                                            {row.expiry.expiresAt ===
                                            null ? null : (
                                                <Time
                                                    value={row.expiry.expiresAt}
                                                />
                                            )}
                                        </span>
                                        {row.timing.backoff.state ===
                                        'none' ? null : (
                                            <Tooltip
                                                content={
                                                    row.timing.backoff.detail
                                                }
                                            >
                                                <span
                                                    tabIndex={0}
                                                    className="flex flex-wrap items-center gap-1.5"
                                                >
                                                    <StatusMark
                                                        tone={
                                                            row.timing.backoff
                                                                .tone
                                                        }
                                                        word={
                                                            row.timing.backoff
                                                                .word
                                                        }
                                                    />
                                                    {row.timing.backoff
                                                        .until ===
                                                    null ? null : (
                                                        <Time
                                                            value={
                                                                row.timing
                                                                    .backoff
                                                                    .until
                                                            }
                                                            mode="absolute"
                                                        />
                                                    )}
                                                </span>
                                            </Tooltip>
                                        )}
                                    </span>
                                ),
                            },
                            {
                                id: 'attempts',
                                header: copy.acmeHttp01.columns.attempts,
                                align: 'end',
                                width: '6rem',
                                cell: (row) => row.run.attemptCount,
                            },
                        ]}
                    />
                ) : (
                    <div className="p-4">
                        <InlineAlert title={copy.acmeHttp01.deniedReadTitle}>
                            {copy.acmeHttp01.deniedReadMessage}
                        </InlineAlert>
                    </div>
                )}
            </Panel>

            {startOpen ? (
                <AcmeHttp01StartSheet
                    onClose={() => {
                        setStartOpen(false)
                    }}
                    onStarted={(order) => {
                        setSelectedId(order.id)
                    }}
                />
            ) : null}
            {selectedId === null ? null : (
                <AcmeHttp01OrderDetailSheet
                    orderId={selectedId}
                    onClose={() => {
                        setSelectedId(null)
                    }}
                    onCancel={openCancel}
                />
            )}
            {cancelTarget === null ? null : (
                <AcmeHttp01CancelSheet
                    orderId={cancelTarget.id}
                    hostname={cancelTarget.hostname}
                    onClose={() => {
                        setCancelTarget(null)
                    }}
                />
            )}
        </>
    )
}
