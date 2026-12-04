'use client'

import { DatabaseBackup, Download, RefreshCw } from 'lucide-react'
import { useState } from 'react'

import {
    useBackups,
    useCreatePlatformBackup,
    useDeletePlatformBackup,
    useDownloadPlatformBackup,
    useRestorePlatformBackup,
} from '@/domains/backups/hooks'
import {
    backupStatus,
    shortChecksum,
    totalBackupBytes,
} from '@/domains/backups/model'

import {
    Button,
    ConfirmDialog,
    DataTable,
    EmptyState,
    InlineAlert,
    KeyValueList,
    PageFrame,
    PageHeader,
    Panel,
    ReadError,
    StatusMark,
    Time,
    formatBytes,
    type DataTableColumn,
} from '@deployer/ui/dashboard'

import type { BackupsItem } from '@deployer/bff-contracts'

const columns: DataTableColumn<BackupsItem>[] = [
    {
        id: 'createdAt',
        header: 'Created',
        primary: true,
        cell: (backup) => <Time value={backup.createdAt} />,
    },
    {
        id: 'database',
        header: 'Database',
        cell: (backup) => (
            <span className="font-mono text-sm">{backup.database}</span>
        ),
    },
    {
        id: 'size',
        header: 'Size',
        align: 'end',
        cell: (backup) => formatBytes(backup.sizeBytes),
    },
    {
        id: 'status',
        header: 'Status',
        cell: (backup) => {
            const mark = backupStatus(backup.status)
            return <StatusMark tone={mark.tone} word={mark.word} />
        },
    },
    {
        id: 'sha256',
        header: 'SHA-256',
        hideBelow: 'md',
        cell: (backup) => (
            <span className="font-mono text-xs">
                {shortChecksum(backup.sha256)}
            </span>
        ),
    },
    {
        id: 'error',
        header: 'Detail',
        hideBelow: 'lg',
        cell: (backup) => backup.error ?? '—',
    },
]

/**
 * Platform database backups: the global Postgres snapshots kept in the
 * `deployer-db-backups` Docker volume.
 *
 * "Back up now" is one manual `pg_dump`. Restore is the destructive path: it
 * runs `pg_restore --clean --if-exists` against the platform's own database and
 * is behind a confirmation dialog, which sends `confirm: true`. Delete removes
 * one archive; the newest completed backup is kept by automatic retention, but
 * an operator can still delete it explicitly.
 */
export default function BackupsPage() {
    const query = useBackups()
    const create = useCreatePlatformBackup()
    const restore = useRestorePlatformBackup()
    const remove = useDeletePlatformBackup()
    const download = useDownloadPlatformBackup()
    const [restoreTarget, setRestoreTarget] = useState<BackupsItem | null>(null)
    const [deleteTarget, setDeleteTarget] = useState<BackupsItem | null>(null)

    const rows = query.data?.backups ?? []
    const last = query.data?.lastBackup ?? null
    const total = query.data?.totalSizeBytes ?? totalBackupBytes(rows)

    return (
        <PageFrame>
            <PageHeader
                title="Backups"
                description="Full dumps of this platform's global Postgres database, kept in a dedicated Docker volume."
                actions={
                    <>
                        <Button
                            variant="secondary"
                            onClick={() => {
                                void query.refetch()
                            }}
                            loading={query.isFetching}
                        >
                            <RefreshCw aria-hidden />
                            Refresh
                        </Button>
                        <Button
                            onClick={() => {
                                create.mutate()
                            }}
                            loading={create.pending}
                        >
                            <DatabaseBackup aria-hidden />
                            Back up now
                        </Button>
                    </>
                }
            />

            <InlineAlert tone="warn" title="A restore overwrites the platform">
                Restoring runs{' '}
                <span className="font-mono">
                    pg_restore --clean --if-exists
                </span>{' '}
                against the platform's own database. Data written after the
                backup is lost, and the platform can be unusable until the
                restore finishes. Restores are never automatic and always ask
                for confirmation.
            </InlineAlert>

            {query.isError ? (
                <ReadError
                    what="the platform database backups"
                    onRetry={() => {
                        void query.refetch()
                    }}
                />
            ) : (
                <>
                    <Panel
                        title="Platform database"
                        padded
                        description="The last successful dump, its age and the configured retention. The dump connects with the same credentials the platform itself uses; the password is passed to the one-shot container as an environment variable, never on its command line."
                    >
                        <KeyValueList
                            items={[
                                {
                                    label: 'Last backup',
                                    value: last ? (
                                        <Time value={last.createdAt} />
                                    ) : (
                                        'No successful backup yet'
                                    ),
                                },
                                {
                                    label: 'Last size',
                                    value:
                                        last === null
                                            ? null
                                            : formatBytes(last.sizeBytes),
                                },
                                {
                                    label: 'Archives',
                                    value: (
                                        <span className="flex flex-wrap items-center gap-2">
                                            {String(rows.length)}
                                            <span className="text-muted-foreground">
                                                {formatBytes(total)} on disk
                                            </span>
                                        </span>
                                    ),
                                },
                                {
                                    label: 'Retention',
                                    value: `${String(query.data?.retentionKeep ?? 7)} newest completed backups; the newest is never pruned`,
                                },
                                {
                                    label: 'Format',
                                    value: (
                                        <span className="font-mono text-sm">
                                            pg_dump --format=custom
                                        </span>
                                    ),
                                },
                            ]}
                        />
                    </Panel>

                    <Panel
                        title="Backup history"
                        meta={`${String(rows.length)} ${rows.length === 1 ? 'archive' : 'archives'}`}
                        description="Newest first. Download an archive for an off-host copy; restore only from a backup you trust."
                    >
                        <DataTable
                            caption="Platform database backups"
                            rows={rows}
                            getRowId={(backup) => backup.id}
                            columns={columns}
                            loading={query.isLoading}
                            maxHeight="none"
                            empty={
                                <EmptyState
                                    title="No backups yet"
                                    hint="Create the first platform database backup. The archive lands in the deployer-db-backups Docker volume, never inside the database data volume."
                                />
                            }
                            rowActions={(backup) => [
                                {
                                    label: 'Download',
                                    icon: <Download aria-hidden />,
                                    onSelect: () => {
                                        download.mutate(backup.id)
                                    },
                                    disabled:
                                        backup.status !== 'completed' ||
                                        download.pending,
                                },
                                {
                                    label: 'Restore…',
                                    separatorBefore: true,
                                    onSelect: () => {
                                        setRestoreTarget(backup)
                                    },
                                    disabled: backup.status !== 'completed',
                                },
                                {
                                    label: 'Delete…',
                                    tone: 'danger',
                                    separatorBefore: true,
                                    onSelect: () => {
                                        setDeleteTarget(backup)
                                    },
                                },
                            ]}
                            rowActionsLabel={(backup) =>
                                `Actions for the platform database backup from ${backup.createdAt}`
                            }
                        />
                    </Panel>
                </>
            )}

            <ConfirmDialog
                open={restoreTarget !== null}
                onOpenChange={(open) => {
                    if (!open) setRestoreTarget(null)
                }}
                title={
                    restoreTarget === null
                        ? 'Restore platform database?'
                        : `Restore the backup from ${new Date(restoreTarget.createdAt).toLocaleString()}?`
                }
                consequence={
                    restoreTarget === null
                        ? 'The platform database is overwritten.'
                        : `pg_restore --clean --if-exists overwrites the platform database '${restoreTarget.database}'. Data written after this backup is lost; the platform may be unusable until the restore finishes. This cannot be undone.`
                }
                confirmLabel="Restore platform database"
                pending={restore.pending}
                onConfirm={async () => {
                    if (restoreTarget === null) return
                    await restore.mutateAsync({
                        backupId: restoreTarget.id,
                        confirm: true,
                    })
                    setRestoreTarget(null)
                }}
            >
                <p className="text-muted-foreground text-sm">
                    Every service that holds a database connection may need a
                    restart after the restore. Do this only during a maintenance
                    window.
                </p>
            </ConfirmDialog>

            <ConfirmDialog
                open={deleteTarget !== null}
                onOpenChange={(open) => {
                    if (!open) setDeleteTarget(null)
                }}
                title={
                    deleteTarget === null
                        ? 'Delete platform database backup?'
                        : `Delete the backup from ${new Date(deleteTarget.createdAt).toLocaleString()}?`
                }
                consequence="The archive and its metadata are removed from the platform backup volume. The platform database itself is not changed."
                confirmLabel="Delete backup"
                pending={remove.pending}
                onConfirm={async () => {
                    if (deleteTarget === null) return
                    await remove.mutateAsync(deleteTarget.id)
                    setDeleteTarget(null)
                }}
            />
        </PageFrame>
    )
}
