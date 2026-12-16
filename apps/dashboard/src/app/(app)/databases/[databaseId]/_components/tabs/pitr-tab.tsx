'use client'

import { Archive, DatabaseBackup, RotateCcw, ShieldOff } from 'lucide-react'
import { useState } from 'react'

import type {
    DatabasePitrBaseBackup,
    DatabasePitrRestorePlan,
    DatabasePitrRestorePoint,
    DatabasePitrWalSegment,
} from '@deployer/bff-contracts'
import type { ManagedDatabase } from '@deployer/contracts-entities'
import {
    Bytes,
    Button,
    CodeBlock,
    ConfirmDialog,
    DataTable,
    EmptyState,
    errorMessage,
    Field,
    InlineAlert,
    KeyValueList,
    Panel,
    ReadError,
    StatusMark,
    TextInput,
    Time,
    type DataTableColumn,
} from '@deployer/ui/dashboard'

import { databaseCopy } from '@/domains/databases/copy'
import {
    useDatabasePitr,
    useDatabasePitrRestoreHistory,
    useDatabasePitrWal,
    useDisableDatabasePitr,
    useEnableDatabasePitr,
    useExecuteDatabaseRestore,
    usePlanDatabaseRestore,
    useRollbackDatabasePitr,
    useTakeDatabaseBaseBackup,
} from '@/domains/databases/hooks'
import {
    baseBackupWalRange,
    pitrBaseBackupStatus,
    pitrRestorePointStatus,
    pitrRollbackUnavailableReason,
    pitrStatus,
    pitrUnsupportedReason,
    shortHash,
    walSegmentLsnRange,
    walSegmentStatus,
} from '@/domains/databases/model'

const baseColumns: DataTableColumn<DatabasePitrBaseBackup>[] = [
    {
        id: 'startedAt',
        header: 'Started',
        primary: true,
        cell: (base) => <Time value={base.startedAt} />,
    },
    {
        id: 'status',
        header: 'Status',
        cell: (base) => <StatusMark {...pitrBaseBackupStatus(base.status)} />,
    },
    {
        id: 'timeline',
        header: 'Timeline',
        hideBelow: 'md',
        cell: (base) => (base.timeline === null ? '—' : String(base.timeline)),
    },
    {
        id: 'lsn',
        header: 'Base LSN',
        hideBelow: 'lg',
        cell: (base) => (
            <span className="font-mono text-xs">
                {baseBackupWalRange(base)}
            </span>
        ),
    },
    {
        id: 'wal',
        header: 'WAL range',
        hideBelow: 'lg',
        cell: (base) => (
            <span className="font-mono text-xs">
                {base.firstWalSegment === null
                    ? '—'
                    : `${base.firstWalSegment} → ${base.lastWalSegment ?? '—'}`}
            </span>
        ),
    },
    {
        id: 'size',
        header: 'Size',
        align: 'end',
        cell: (base) => <Bytes value={base.sizeBytes} />,
    },
    {
        id: 'checksum',
        header: 'SHA-256',
        hideBelow: 'md',
        cell: (base) => (
            <span className="font-mono text-xs">
                {shortHash(base.checksum)}
            </span>
        ),
    },
    {
        id: 'error',
        header: 'Detail',
        hideBelow: 'lg',
        cell: (base) =>
            base.error === null ? (
                <span className="text-muted-foreground">—</span>
            ) : (
                <span className="text-fault text-sm">{base.error}</span>
            ),
    },
]

const walColumns: DataTableColumn<DatabasePitrWalSegment>[] = [
    {
        id: 'segment',
        header: 'Segment',
        primary: true,
        cell: (segment) => (
            <span className="font-mono text-xs">{segment.segment}</span>
        ),
    },
    {
        id: 'timeline',
        header: 'Timeline',
        cell: (segment) => String(segment.timeline),
    },
    {
        id: 'status',
        header: 'Status',
        cell: (segment) => <StatusMark {...walSegmentStatus(segment.status)} />,
    },
    {
        id: 'lsn',
        header: 'LSN range',
        hideBelow: 'md',
        cell: (segment) => (
            <span className="font-mono text-xs">
                {walSegmentLsnRange(segment)}
            </span>
        ),
    },
    {
        id: 'size',
        header: 'Size',
        align: 'end',
        cell: (segment) => <Bytes value={segment.sizeBytes} />,
    },
    {
        id: 'archivedAt',
        header: 'Archived',
        align: 'end',
        hideBelow: 'sm',
        cell: (segment) =>
            segment.archivedAt === null ? (
                <span className="text-muted-foreground">—</span>
            ) : (
                <Time value={segment.archivedAt} />
            ),
    },
]

function intervalLabel(seconds: number): string {
    return seconds % 86_400 === 0
        ? `${String(seconds / 86_400)} days`
        : `${String(seconds)} seconds`
}

/**
 * Point-in-time recovery for a managed Postgres database.
 *
 * Supporting a second engine here would be a lie: the runtime refuses PITR unless the
 * engine is Postgres and the data layout is one named volume. A non-Postgres database
 * shows the runtime's exact sentence and no controls.
 */
export function PitrTab({ database }: { database: ManagedDatabase }) {
    const isPostgres = database.engine === 'postgres'
    const pitr = useDatabasePitr(database.id, isPostgres)
    const wal = useDatabasePitrWal(database.id, isPostgres)
    const enable = useEnableDatabasePitr()
    const disable = useDisableDatabasePitr()
    const baseBackup = useTakeDatabaseBaseBackup()
    const plan = usePlanDatabaseRestore(database.id)
    const restore = useExecuteDatabaseRestore(database.id)
    const history = useDatabasePitrRestoreHistory(database.id, isPostgres)
    const rollback = useRollbackDatabasePitr(database.id)
    const [target, setTarget] = useState('')
    const [planned, setPlanned] = useState<DatabasePitrRestorePlan | null>(null)
    const [enableOpen, setEnableOpen] = useState(false)
    const [disableOpen, setDisableOpen] = useState(false)
    const [restoreOpen, setRestoreOpen] = useState(false)
    const [rollbackTarget, setRollbackTarget] =
        useState<DatabasePitrRestorePoint | null>(null)
    const pitrCopy = databaseCopy.pitr

    const unsupported = pitrUnsupportedReason(database.engine)
    if (unsupported !== null) {
        return (
            <Panel title="Point-in-time recovery" padded>
                <InlineAlert tone="warn" title="Not available for this engine">
                    {unsupported}. The runtime only archives WAL for Postgres,
                    so this screen will not offer a disabled control that could
                    never work.
                </InlineAlert>
            </Panel>
        )
    }

    if (pitr.isError && pitr.data === undefined) {
        return (
            <Panel title="Point-in-time recovery">
                <ReadError
                    what="the point-in-time recovery status"
                    onRetry={() => {
                        void pitr.refetch()
                    }}
                />
            </Panel>
        )
    }

    const status = pitr.data
    const config = status?.config ?? null
    const enabled = config?.enabled === true
    const bases = status?.baseBackups ?? []
    const summary = status?.wal
    const segments = wal.data?.segments ?? []
    const lastError =
        (enable.error !== null ? errorMessage(enable.error) : null) ??
        (disable.error !== null ? errorMessage(disable.error) : null) ??
        (baseBackup.error !== null ? errorMessage(baseBackup.error) : null) ??
        (rollback.error !== null ? errorMessage(rollback.error) : null)
    const targetDate = target === '' ? null : new Date(target)
    const targetValid =
        targetDate !== null && !Number.isNaN(targetDate.getTime())
    const restoreResult = restore.data ?? null
    const restorePoints = history.data?.restores ?? []

    function chooseTarget(value: string): void {
        setTarget(value)
        setPlanned(null)
    }

    return (
        <div className="space-y-6">
            {lastError === null ? null : (
                <InlineAlert
                    tone="danger"
                    title="The runtime refused the change"
                >
                    {lastError}
                </InlineAlert>
            )}

            <Panel
                title="Point-in-time recovery"
                padded
                description="PITR mounts a separate WAL archive volume and restarts Postgres with wal_level=replica. The archive volume is never the data volume."
                actions={
                    <span className="flex flex-wrap gap-2">
                        {enabled ? (
                            <Button
                                variant="secondary"
                                size="sm"
                                loading={baseBackup.pending}
                                disabled={database.status !== 'running'}
                                onClick={() => {
                                    enable.reset()
                                    disable.reset()
                                    baseBackup.mutate(database.id)
                                }}
                            >
                                <DatabaseBackup aria-hidden />
                                Take base backup
                            </Button>
                        ) : (
                            <Button
                                variant="primary"
                                size="sm"
                                onClick={() => {
                                    setEnableOpen(true)
                                }}
                            >
                                <Archive aria-hidden />
                                Enable PITR
                            </Button>
                        )}
                        {enabled ? (
                            <Button
                                variant="danger"
                                size="sm"
                                onClick={() => {
                                    setDisableOpen(true)
                                }}
                            >
                                <ShieldOff aria-hidden />
                                Disable
                            </Button>
                        ) : null}
                    </span>
                }
            >
                <KeyValueList
                    items={[
                        {
                            label: 'Status',
                            value: (
                                <StatusMark
                                    {...pitrStatus(
                                        config?.status ?? 'disabled'
                                    )}
                                />
                            ),
                        },
                        {
                            label: 'Archive volume',
                            value: config?.archiveVolume ?? null,
                            mono: true,
                        },
                        {
                            label: 'Destination',
                            value: config?.archiveDestination ?? null,
                        },
                        {
                            label: 'Base interval',
                            value:
                                config === null
                                    ? null
                                    : intervalLabel(config.baseIntervalSeconds),
                        },
                        {
                            label: 'Base retention',
                            value:
                                config === null
                                    ? null
                                    : `${String(config.baseRetentionDays)} days`,
                        },
                        {
                            label: 'WAL retention',
                            value:
                                config === null
                                    ? null
                                    : `${String(config.walRetentionDays)} days`,
                        },
                        {
                            label: 'Last archive',
                            value:
                                config?.lastArchiveAt === undefined ||
                                config.lastArchiveAt === null ? (
                                    'No segment archived yet'
                                ) : (
                                    <Time value={config.lastArchiveAt} />
                                ),
                        },
                        {
                            label: 'Last base backup',
                            value:
                                config?.lastBaseBackupAt === undefined ||
                                config.lastBaseBackupAt === null ? (
                                    'Never'
                                ) : (
                                    <Time value={config.lastBaseBackupAt} />
                                ),
                        },
                        {
                            label: 'Next base backup',
                            value:
                                config?.nextBaseBackupAt === undefined ||
                                config.nextBaseBackupAt === null ? (
                                    'Not scheduled'
                                ) : (
                                    <Time value={config.nextBaseBackupAt} />
                                ),
                        },
                        {
                            label: 'Last restore',
                            value:
                                config?.lastRestoreAt === undefined ||
                                config.lastRestoreAt === null ? (
                                    'Never'
                                ) : (
                                    <Time value={config.lastRestoreAt} />
                                ),
                        },
                    ]}
                />
                {enabled && database.status !== 'running' ? (
                    <p className="text-muted-foreground mt-3 text-sm">
                        Take base backup is disabled because the runtime reports
                        the database as {database.status}; a base backup needs
                        the running lifecycle state.
                    </p>
                ) : null}
                {enabled ? (
                    <p className="text-muted-foreground mt-3 text-sm">
                        A base backup runs inside the request. If the screen
                        reports a timeout, the runtime may still be working;
                        refresh the status before retrying.
                    </p>
                ) : null}
                {status?.lastArchiveFailure === null ||
                status?.lastArchiveFailure === undefined ? null : (
                    <InlineAlert
                        tone="danger"
                        title="The last archive attempt failed"
                    >
                        {status.lastArchiveFailure}
                    </InlineAlert>
                )}
            </Panel>

            {rollback.data === undefined ? null : (
                <InlineAlert tone="info" title={pitrCopy.rollbackAction}>
                    {rollback.data.message}
                </InlineAlert>
            )}

            <Panel
                title={pitrCopy.historyTitle}
                meta={`${String(restorePoints.length)}`}
                description={pitrCopy.historyDescription}
            >
                {history.isError && history.data === undefined ? (
                    <ReadError
                        what={pitrCopy.historyReadWhat}
                        onRetry={() => {
                            void history.refetch()
                        }}
                    />
                ) : (
                    <DataTable
                        caption={pitrCopy.historyTitle}
                        rows={restorePoints}
                        getRowId={(point) => point.id}
                        loading={history.isLoading}
                        maxHeight="24rem"
                        columns={[
                            {
                                id: 'requestedAt',
                                header: pitrCopy.columns.requestedAt,
                                primary: true,
                                cell: (point) => (
                                    <Time value={point.requestedAt} />
                                ),
                            },
                            {
                                id: 'status',
                                header: pitrCopy.columns.status,
                                cell: (point) => (
                                    <StatusMark
                                        {...pitrRestorePointStatus(
                                            point.status
                                        )}
                                    />
                                ),
                            },
                            {
                                id: 'targetTime',
                                header: pitrCopy.columns.targetTime,
                                hideBelow: 'md',
                                cell: (point) => (
                                    <Time
                                        value={point.targetTime}
                                        mode="absolute"
                                    />
                                ),
                            },
                            {
                                id: 'timeline',
                                header: pitrCopy.columns.timeline,
                                hideBelow: 'md',
                                cell: (point) =>
                                    point.timeline === null
                                        ? '—'
                                        : String(point.timeline),
                            },
                            {
                                id: 'previousVolume',
                                header: pitrCopy.columns.previousVolume,
                                hideBelow: 'lg',
                                cell: (point) => (
                                    <span className="font-mono text-xs">
                                        {point.previousVolume ?? '—'}
                                    </span>
                                ),
                            },
                            {
                                id: 'rolledBackAt',
                                header: pitrCopy.columns.rolledBackAt,
                                hideBelow: 'lg',
                                cell: (point) =>
                                    point.rolledBackAt === null ? (
                                        '—'
                                    ) : (
                                        <Time
                                            value={point.rolledBackAt}
                                            mode="absolute"
                                        />
                                    ),
                            },
                            {
                                id: 'error',
                                header: pitrCopy.columns.error,
                                hideBelow: 'sm',
                                cell: (point) =>
                                    point.error ?? (
                                        <span className="text-muted-foreground">
                                            —
                                        </span>
                                    ),
                            },
                        ]}
                        empty={
                            <EmptyState
                                title={pitrCopy.noHistoryTitle}
                                hint={pitrCopy.noHistoryHint}
                            />
                        }
                        rowActions={(point) => [
                            {
                                label: pitrCopy.rollbackAction,
                                disabled:
                                    rollback.pending ||
                                    pitrRollbackUnavailableReason(
                                        point,
                                        database.engine
                                    ) !== null,
                                onSelect: () => {
                                    rollback.reset()
                                    setRollbackTarget(point)
                                },
                            },
                        ]}
                        rowActionsLabel={(point) =>
                            pitrCopy.rollbackRowLabel(point.id)
                        }
                    />
                )}
                <p className="text-muted-foreground px-4 pb-3 text-sm">
                    {pitrCopy.rollbackHint}
                </p>
            </Panel>

            <Panel
                title="Recoverable window"
                padded
                description="Resolved from the archive's recorded base start and the newest archived WAL, not the last contiguous segment. A missing segment is a gap; a restore across it is refused. The window itself comes from the archive."
            >
                <KeyValueList
                    items={[
                        {
                            label: 'Recoverable from',
                            value:
                                status?.recoverableFrom === null ||
                                status?.recoverableFrom === undefined ? (
                                    'No completed base backup yet'
                                ) : (
                                    <Time
                                        value={status.recoverableFrom}
                                        mode="absolute"
                                    />
                                ),
                        },
                        {
                            label: 'Recoverable to',
                            value:
                                status?.recoverableTo === null ||
                                status?.recoverableTo === undefined ? (
                                    'No WAL archived yet'
                                ) : (
                                    <Time
                                        value={status.recoverableTo}
                                        mode="absolute"
                                    />
                                ),
                        },
                    ]}
                />
            </Panel>

            <Panel
                title="Base backups"
                meta={`${String(bases.length)} ${
                    bases.length === 1 ? 'backup' : 'backups'
                }`}
                description="A base backup anchors the WAL range. The newest completed base is never pruned."
            >
                {pitr.isLoading ? (
                    <p className="text-muted-foreground px-4 py-3 text-sm">
                        Reading the archive…
                    </p>
                ) : (
                    <DataTable
                        caption="PITR base backups"
                        rows={bases}
                        getRowId={(base) => base.id}
                        columns={baseColumns}
                        maxHeight="none"
                        empty={
                            <EmptyState
                                title={
                                    enabled
                                        ? 'No base backup yet'
                                        : 'PITR is not enabled'
                                }
                                hint={
                                    enabled
                                        ? 'Take the first base backup. WAL archiving alone is not enough to recover; a base gives recovery a starting point.'
                                        : 'Enable PITR to mount the archive volume and start WAL archiving. A base backup can then be taken.'
                                }
                            />
                        }
                    />
                )}
            </Panel>

            <Panel
                title="WAL archive"
                meta={
                    summary === undefined
                        ? undefined
                        : `${String(summary.archived)} archived · ${String(
                              summary.missing
                          )} missing`
                }
                padded
                description="Every segment the runtime scanned in the separate archive volume. A missing segment is a gap a restore will refuse to cross."
            >
                {wal.isError && wal.data === undefined ? (
                    <ReadError
                        what="the WAL archive"
                        onRetry={() => {
                            void wal.refetch()
                        }}
                    />
                ) : (
                    <>
                        <KeyValueList
                            items={[
                                {
                                    label: 'Archived',
                                    value:
                                        summary === undefined
                                            ? null
                                            : String(summary.archived),
                                },
                                {
                                    label: 'Missing',
                                    value:
                                        summary === undefined
                                            ? null
                                            : String(summary.missing),
                                },
                                {
                                    label: 'Pruned',
                                    value:
                                        summary === undefined
                                            ? null
                                            : String(summary.pruned),
                                },
                                {
                                    label: 'Total size',
                                    value:
                                        summary === undefined ? null : (
                                            <Bytes value={summary.totalBytes} />
                                        ),
                                },
                                {
                                    label: 'Range',
                                    value:
                                        summary?.firstSegment === null ||
                                        summary?.firstSegment === undefined ? (
                                            'No segment archived yet'
                                        ) : (
                                            <span className="font-mono text-xs">
                                                {summary.firstSegment} →{' '}
                                                {summary.lastSegment ?? '—'}
                                            </span>
                                        ),
                                },
                                {
                                    label: 'Last archived',
                                    value:
                                        summary?.lastArchivedAt === null ||
                                        summary?.lastArchivedAt ===
                                            undefined ? (
                                            'Never'
                                        ) : (
                                            <Time
                                                value={summary.lastArchivedAt}
                                            />
                                        ),
                                },
                            ]}
                        />
                        {status?.archive === null ||
                        status?.archive === undefined ? null : (
                            <div className="mt-4 space-y-2">
                                <p className="text-muted-foreground text-sm">
                                    Archive volume{' '}
                                    <span className="font-mono">
                                        {status.archive.volume}
                                    </span>{' '}
                                    at{' '}
                                    <span className="font-mono">
                                        {status.archive.path}
                                    </span>
                                    . The command Postgres runs:
                                </p>
                                <CodeBlock
                                    code={status.archive.command}
                                    label="WAL archive command"
                                    lang="shell"
                                    wrap
                                    maxHeight="none"
                                />
                            </div>
                        )}
                        <div className="mt-4">
                            <DataTable
                                caption="Archived WAL segments"
                                rows={segments}
                                getRowId={(segment) =>
                                    `${String(segment.timeline)}:${segment.segment}`
                                }
                                columns={walColumns}
                                loading={wal.isLoading}
                                maxHeight="24rem"
                                empty={
                                    <EmptyState
                                        title="No WAL segment"
                                        hint="Segments appear after PITR is enabled and Postgres archives its first WAL file."
                                    />
                                }
                            />
                        </div>
                    </>
                )}
            </Panel>

            <Panel
                title="Restore to a point in time"
                padded
                description="Planning resolves a base and a contiguous WAL range without changing anything. The execution then recovers into a scratch volume, verifies it, and only then cuts the live service over. A restore runs inside the request; if the screen times out, refresh the status before retrying."
            >
                <div className="flex flex-col gap-4 sm:flex-row sm:items-end">
                    <Field
                        label="Restore to"
                        hint="Local time in this browser's timezone. The runtime compares the resolved instant with the archive's recorded times; the recoverable window itself comes from the archive."
                        className="w-full sm:max-w-sm"
                    >
                        <TextInput
                            type="datetime-local"
                            value={target}
                            onChange={(event) => {
                                chooseTarget(event.target.value)
                            }}
                        />
                    </Field>
                    <Button
                        variant="secondary"
                        loading={plan.pending}
                        disabled={!targetValid}
                        onClick={() => {
                            if (targetDate === null) return
                            restore.reset()
                            plan.mutate(targetDate, {
                                onSuccess: (nextPlan) => {
                                    setPlanned(nextPlan)
                                },
                            })
                        }}
                    >
                        Plan restore
                    </Button>
                </div>

                {plan.error === null ? null : (
                    <InlineAlert
                        tone="danger"
                        title="The runtime refused this target"
                    >
                        {errorMessage(plan.error)}
                    </InlineAlert>
                )}

                {planned === null ? (
                    <p className="text-muted-foreground text-sm">
                        A target after the newest archived WAL, before the
                        oldest base, or across a missing segment is refused with
                        the runtime's own reason.
                    </p>
                ) : (
                    <div className="space-y-4">
                        <KeyValueList
                            items={[
                                {
                                    label: 'Target',
                                    value: (
                                        <Time
                                            value={planned.targetTime}
                                            mode="absolute"
                                        />
                                    ),
                                },
                                {
                                    label: 'Base backup',
                                    value: planned.baseBackupId,
                                    mono: true,
                                },
                                {
                                    label: 'Base timeline',
                                    value: String(planned.baseTimeline),
                                },
                                {
                                    label: 'Base LSN',
                                    value: (
                                        <span className="font-mono text-xs">
                                            {planned.baseStartLsn ?? '—'} →{' '}
                                            {planned.baseStopLsn}
                                        </span>
                                    ),
                                },
                                {
                                    label: 'WAL range',
                                    value: (
                                        <span className="font-mono text-xs">
                                            {planned.firstWalSegment} →{' '}
                                            {planned.lastWalSegment}
                                        </span>
                                    ),
                                },
                                {
                                    label: 'WAL segments',
                                    value: (
                                        <span className="flex flex-wrap items-center gap-1">
                                            {String(planned.walSegmentCount)}
                                            <span className="text-muted-foreground">
                                                segments ·
                                            </span>
                                            <Bytes value={planned.walBytes} />
                                        </span>
                                    ),
                                },
                                {
                                    label: 'New timeline',
                                    value: String(planned.newTimeline),
                                },
                                {
                                    label: 'Archive lag',
                                    value: `${String(
                                        planned.archiveLagSeconds
                                    )} seconds behind the newest archived WAL`,
                                },
                            ]}
                        />
                        <CodeBlock
                            code={planned.restoreCommand}
                            label="Restore command"
                            lang="shell"
                            wrap
                            maxHeight="none"
                        />
                        <Button
                            variant="danger"
                            onClick={() => {
                                setRestoreOpen(true)
                            }}
                        >
                            <RotateCcw aria-hidden />
                            Restore to this point
                        </Button>
                    </div>
                )}
            </Panel>

            {restoreResult === null ? null : (
                <Panel title="Last restore" padded>
                    <InlineAlert tone="info" title="The restore completed">
                        {restoreResult.message}
                    </InlineAlert>
                    <div className="mt-4">
                        <KeyValueList
                            items={[
                                {
                                    label: 'Recovered volume',
                                    value: restoreResult.recoveredVolume,
                                    mono: true,
                                },
                                {
                                    label: 'Previous volume',
                                    value: restoreResult.previousVolume,
                                    mono: true,
                                },
                                {
                                    label: 'Timeline',
                                    value: String(restoreResult.timeline),
                                },
                                {
                                    label: 'Verified',
                                    value: (
                                        <Time
                                            value={restoreResult.verifiedAt}
                                            mode="absolute"
                                        />
                                    ),
                                },
                                {
                                    label: 'Restored',
                                    value: (
                                        <Time
                                            value={restoreResult.restoredAt}
                                            mode="absolute"
                                        />
                                    ),
                                },
                            ]}
                        />
                    </div>
                </Panel>
            )}

            <ConfirmDialog
                open={enableOpen}
                onOpenChange={setEnableOpen}
                title="Enable point-in-time recovery?"
                consequence="The runtime creates a separate WAL archive volume and restarts Postgres with wal_level=replica and an archive_command. Existing data stays on the data volume. Defaults: local-volume, a base every 24 hours, and 7 days of base and WAL retention."
                confirmLabel="Enable PITR"
                pending={enable.pending}
                onConfirm={async () => {
                    disable.reset()
                    baseBackup.reset()
                    await enable.mutateAsync({ databaseId: database.id })
                    setEnableOpen(false)
                }}
            />

            <ConfirmDialog
                open={disableOpen}
                onOpenChange={setDisableOpen}
                title="Disable point-in-time recovery?"
                consequence="The runtime stops archiving WAL and removes the archive mount from the service. The archive volume is kept, so this is not a data-destruction step."
                confirmLabel="Disable PITR"
                destructive={false}
                pending={disable.pending}
                onConfirm={async () => {
                    enable.reset()
                    baseBackup.reset()
                    await disable.mutateAsync(database.id)
                    setDisableOpen(false)
                }}
            />

            <ConfirmDialog
                open={rollbackTarget !== null}
                onOpenChange={(open) => {
                    if (!open) setRollbackTarget(null)
                }}
                title={pitrCopy.rollbackTitle}
                consequence={pitrCopy.rollbackConsequence}
                confirmLabel={pitrCopy.rollbackConfirm}
                confirmPhrase={database.name}
                pending={rollback.pending}
                onConfirm={async () => {
                    if (rollbackTarget === null) return
                    await rollback.mutateAsync({
                        restorePointId: rollbackTarget.id,
                        confirm: true,
                    })
                    setRollbackTarget(null)
                }}
            />

            <ConfirmDialog
                open={restoreOpen}
                onOpenChange={setRestoreOpen}
                title={`Restore ${database.name} to the planned point?`}
                consequence={
                    planned === null
                        ? pitrCopy.restoreConsequencePlanned(database.name)
                        : pitrCopy.restoreConsequence(
                              planned.baseBackupId.slice(0, 8),
                              planned.firstWalSegment,
                              planned.lastWalSegment
                          )
                }
                confirmLabel="Restore database"
                confirmPhrase={database.name}
                pending={restore.pending}
                onConfirm={async () => {
                    if (planned === null) return
                    await restore.mutateAsync({
                        targetTime: new Date(planned.targetTime),
                        confirm: true,
                    })
                    setRestoreOpen(false)
                    setPlanned(null)
                    setTarget('')
                }}
            />
        </div>
    )
}
