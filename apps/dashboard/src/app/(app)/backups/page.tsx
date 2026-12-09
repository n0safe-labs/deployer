'use client'

import {
    Copy,
    DatabaseBackup,
    Download,
    RefreshCw,
    ShieldCheck,
} from 'lucide-react'
import { useState } from 'react'

import type { BackupsItem } from '@deployer/bff-contracts'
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
    Skeleton,
    StatusMark,
    Time,
    formatBytes,
    type DataTableColumn,
} from '@deployer/ui/dashboard'

import { isForbiddenError } from '@/domains/access/format'
import {
    useBackups,
    useCopyPlatformBackupToDestination,
    useCreatePlatformBackup,
    useDeletePlatformBackup,
    useDownloadPlatformBackup,
    useDrillPlatformBackup,
    useRestorePlatformBackup,
} from '@/domains/backups/hooks'
import {
    backupArchiveCounts,
    backupEncryptionStatus,
    backupNeedsCopy,
    backupReadSource,
    backupRemoteStatus,
    backupStatus,
    copySourceLabel,
    copySpreadSummary,
    destinationLabel,
    drillDetail,
    drillStatus,
    encryptionKeyStatus,
    shortChecksum,
    sourceDestinationLabel,
} from '@/domains/backups/model'
import { AppLink } from '@/lib/app-link'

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
        id: 'remote',
        header: 'Destination',
        cell: (backup) => {
            const primary = backupRemoteStatus(backup.remote.status)
            const secondary = backupRemoteStatus(backup.secondary.status)
            const source = sourceDestinationLabel(backup.sourceDestination)
            return (
                <span className="flex flex-col gap-1">
                    <span className="flex flex-wrap items-center gap-2">
                        <span className="text-muted-foreground text-xs">
                            Primary
                        </span>
                        <StatusMark tone={primary.tone} word={primary.word} />
                        {backup.remote.status === 'ok' &&
                        backup.remote.uploadedAt !== null ? (
                            <span className="text-muted-foreground text-xs">
                                Verified at{' '}
                                <Time
                                    value={backup.remote.uploadedAt}
                                    mode="absolute"
                                />
                            </span>
                        ) : null}
                    </span>
                    <span className="flex flex-wrap items-center gap-2">
                        <span className="text-muted-foreground text-xs">
                            Secondary
                        </span>
                        <StatusMark
                            tone={secondary.tone}
                            word={secondary.word}
                        />
                        {backup.secondary.status === 'ok' &&
                        backup.secondary.uploadedAt !== null ? (
                            <span className="text-muted-foreground text-xs">
                                Verified at{' '}
                                <Time
                                    value={backup.secondary.uploadedAt}
                                    mode="absolute"
                                />
                            </span>
                        ) : null}
                    </span>
                    {backup.source === 'remote' && source !== null ? (
                        <span className="text-muted-foreground text-xs">
                            {source}
                        </span>
                    ) : null}
                </span>
            )
        },
    },
    {
        id: 'encryption',
        header: 'Encryption',
        cell: (backup) => {
            const mark = backupEncryptionStatus(backup.encryption)
            return (
                <span className="flex flex-wrap items-center gap-2">
                    <StatusMark tone={mark.tone} word={mark.word} />
                    {backup.encryption.version === null ? null : (
                        <span className="text-muted-foreground text-xs">
                            v{String(backup.encryption.version)}
                        </span>
                    )}
                </span>
            )
        },
    },
    {
        id: 'drill',
        header: 'Last drill',
        hideBelow: 'md',
        cell: (backup) => {
            const mark = drillStatus(backup.lastDrill)
            const detail = drillDetail(backup.lastDrill)
            return (
                <span className="flex flex-col gap-1">
                    <StatusMark tone={mark.tone} word={mark.word} />
                    {backup.lastDrill === null ? null : (
                        <span className="text-muted-foreground text-xs">
                            <Time value={backup.lastDrill.finishedAt} />
                            {detail === null ? null : ` · ${detail}`}
                        </span>
                    )}
                </span>
            )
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
 * Platform database backups: the control-plane Postgres snapshots kept in the
 * `deployer-db-backups` Docker volume.
 *
 * "Back up now" is one manual `pg_dump` that runs inside the request. Restore
 * is the destructive path: it runs `pg_restore --clean --if-exists` against the
 * platform's own database and is behind a confirmation dialog, which sends
 * `confirm: true`. Delete removes the local archive and asks the destinations
 * to remove their copies; the runtime does not report per-destination results.
 */
export default function BackupsPage() {
    const query = useBackups()
    const create = useCreatePlatformBackup()
    const restore = useRestorePlatformBackup()
    const remove = useDeletePlatformBackup()
    const download = useDownloadPlatformBackup()
    const copy = useCopyPlatformBackupToDestination()
    const drill = useDrillPlatformBackup()
    const [restoreTarget, setRestoreTarget] = useState<BackupsItem | null>(null)
    const [deleteTarget, setDeleteTarget] = useState<BackupsItem | null>(null)
    const [downloadTarget, setDownloadTarget] = useState<BackupsItem | null>(
        null
    )

    const data = query.data
    const rows = data?.backups ?? []
    const last = data?.lastBackup ?? null
    const destination = data?.destination ?? null
    const secondaryDestination = data?.secondaryDestination ?? null
    const counts = backupArchiveCounts(rows)
    const busy =
        create.pending ||
        restore.pending ||
        remove.pending ||
        download.pending ||
        copy.pending ||
        drill.pending
    // A denied read cannot succeed on retry, so it is a role statement, not a
    // retryable outage. The header stays, without actions.
    const denied =
        query.isError && data === undefined && isForbiddenError(query.error)

    return (
        <PageFrame>
            <PageHeader
                title="Platform database backups"
                description="These are the platform's own control-plane Postgres snapshots, not tenant databases; managed database backups live under each database. Dumps are kept in a dedicated Docker volume and optionally copied to a primary and a secondary S3-compatible destination."
                actions={
                    denied ? undefined : (
                        <>
                            <Button variant="quiet" asChild>
                                <AppLink href="/databases">
                                    Managed databases
                                </AppLink>
                            </Button>
                            <Button variant="quiet" asChild>
                                <AppLink href="/audit?action=backup.restore">
                                    Audit history
                                </AppLink>
                            </Button>
                            <Button
                                variant="secondary"
                                onClick={() => {
                                    void query.refetch()
                                }}
                                loading={query.isFetching}
                                disabled={busy}
                            >
                                <RefreshCw aria-hidden />
                                Refresh
                            </Button>
                            <Button
                                onClick={() => {
                                    create.mutate()
                                }}
                                loading={create.pending}
                                disabled={busy}
                            >
                                <DatabaseBackup aria-hidden />
                                Back up now
                            </Button>
                        </>
                    )
                }
            />

            {query.isPending ? (
                <div className="space-y-6" aria-busy="true">
                    <Skeleton className="h-48 w-full" />
                    <Skeleton className="h-64 w-full" />
                </div>
            ) : denied ? (
                <EmptyState
                    title="Platform operators only"
                    hint="Reading and changing platform database backups requires a platform administrator or operator role."
                />
            ) : query.isError || data === undefined ? (
                <ReadError
                    what="the platform database backups"
                    onRetry={() => {
                        void query.refetch()
                    }}
                />
            ) : (
                <>
                    <InlineAlert
                        tone="warn"
                        title="A restore overwrites the platform"
                    >
                        Restoring runs{' '}
                        <span className="font-mono">
                            pg_restore --clean --if-exists
                        </span>{' '}
                        against the platform's own database. Data written after
                        the backup is lost, the schema and migration state are
                        rolled back to the backup, and the platform can be
                        unusable until the restore finishes. Restores are never
                        automatic and always ask for confirmation.
                    </InlineAlert>

                    <Panel
                        title="Platform database"
                        padded
                        description={
                            <>
                                The last successful dump, its age and the
                                configured retention. Automatic backups are
                                configured on the server by{' '}
                                <span className="font-mono">
                                    PLATFORM_DB_BACKUP_INTERVAL_SECONDS
                                </span>
                                ; this screen does not read the schedule. Only
                                the newest backup's drill is shown; the contract
                                does not expose a drill history.
                            </>
                        }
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
                                        <span className="flex flex-wrap items-center gap-x-2">
                                            <span>
                                                {String(counts.local)}{' '}
                                                {counts.local === 1
                                                    ? 'local archive'
                                                    : 'local archives'}
                                            </span>
                                            <span className="text-muted-foreground">
                                                {formatBytes(counts.localBytes)}{' '}
                                                on disk
                                            </span>
                                            {counts.remoteOnly === 0 ? null : (
                                                <span className="text-muted-foreground">
                                                    {String(counts.remoteOnly)}{' '}
                                                    remote only
                                                </span>
                                            )}
                                            {counts.failed === 0 ? null : (
                                                <span className="text-muted-foreground">
                                                    {String(counts.failed)}{' '}
                                                    failed
                                                </span>
                                            )}
                                        </span>
                                    ),
                                },
                                {
                                    label: 'Retention',
                                    value: `${String(data.retentionKeep)} newest completed backups; the newest is never pruned`,
                                },
                                {
                                    label: 'Format',
                                    value: (
                                        <span className="font-mono text-sm">
                                            pg_dump --format=custom
                                        </span>
                                    ),
                                },
                                {
                                    label: 'Encryption',
                                    value: encryptionKeyStatus(data.encryption),
                                },
                                {
                                    label: "Newest backup's drill",
                                    value:
                                        last === null
                                            ? 'No successful backup yet'
                                            : last.lastDrill === null
                                              ? 'Not drilled yet'
                                              : `${drillStatus(last.lastDrill).word} · ${last.lastDrill.message}`,
                                },
                                {
                                    label: 'Destination',
                                    value:
                                        destination === null
                                            ? 'Not configured'
                                            : destination.configured
                                              ? destinationLabel(
                                                    `s3://${destination.bucket ?? ''}/${destination.prefix ?? ''}`
                                                )
                                              : destination.misconfigured
                                                ? 'Misconfigured'
                                                : 'Not configured',
                                },
                                {
                                    label: 'Destination health',
                                    value: destination?.configured
                                        ? destination.healthy === true
                                            ? 'Healthy'
                                            : destination.healthy === false
                                              ? `Unreachable: ${destination.reason ?? 'the health check failed'}`
                                              : 'Not checked yet'
                                        : (destination?.reason ?? null),
                                },
                                {
                                    label: 'Secondary destination',
                                    value: data.secondaryDestination.configured
                                        ? destinationLabel(
                                              `s3://${data.secondaryDestination.bucket ?? ''}/${data.secondaryDestination.prefix ?? ''}`
                                          )
                                        : data.secondaryDestination
                                                .misconfigured
                                          ? `Misconfigured: ${data.secondaryDestination.reason ?? 'check the BACKUP_S3_SECONDARY_* variables'}`
                                          : 'Not configured',
                                },
                                {
                                    label: 'Secondary health',
                                    value: data.secondaryDestination.configured
                                        ? data.secondaryDestination.healthy ===
                                          true
                                            ? 'Healthy'
                                            : data.secondaryDestination
                                                    .healthy === false
                                              ? `Unreachable: ${data.secondaryDestination.reason ?? 'the health check failed'}`
                                              : 'Not checked yet'
                                        : null,
                                },
                                {
                                    label: 'Copy spread',
                                    value: copySpreadSummary(rows),
                                },
                            ]}
                        />
                    </Panel>

                    <Panel
                        title="Backup history"
                        meta={`${String(counts.completed)} completed ${counts.completed === 1 ? 'backup' : 'backups'}`}
                        description="Newest first. Restore from a local archive or, when the local copy is gone, from the off-host destination. A remote copy is only called verified when the destination returned the uploaded checksum. Back up now runs the dump inside the request; a row appears when it finishes."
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
                            rowActions={(backup) => {
                                const needsCopy = backupNeedsCopy(backup, {
                                    primary: destination?.configured === true,
                                    secondary:
                                        secondaryDestination?.configured ===
                                        true,
                                })
                                const retryCopy =
                                    (destination?.configured === true &&
                                        backup.remote.status === 'failed') ||
                                    (secondaryDestination?.configured ===
                                        true &&
                                        backup.secondary.status === 'failed')
                                const actions = [
                                    {
                                        label: 'Download…',
                                        icon: <Download aria-hidden />,
                                        onSelect: () => {
                                            setDownloadTarget(backup)
                                        },
                                        disabled:
                                            busy ||
                                            backup.status !== 'completed',
                                    },
                                    ...(needsCopy
                                        ? [
                                              {
                                                  label: retryCopy
                                                      ? 'Retry copy…'
                                                      : 'Copy to destination…',
                                                  icon: <Copy aria-hidden />,
                                                  onSelect: () => {
                                                      copy.mutate(backup.id)
                                                  },
                                                  disabled: busy,
                                              },
                                          ]
                                        : []),
                                    {
                                        label: 'Run restore drill',
                                        icon: <ShieldCheck aria-hidden />,
                                        onSelect: () => {
                                            drill.mutate(backup.id)
                                        },
                                        disabled:
                                            busy ||
                                            backup.status !== 'completed',
                                    },
                                    {
                                        label: 'Restore…',
                                        separatorBefore: true,
                                        onSelect: () => {
                                            setRestoreTarget(backup)
                                        },
                                        disabled:
                                            busy ||
                                            backup.status !== 'completed',
                                    },
                                    {
                                        label: 'Delete…',
                                        tone: 'danger' as const,
                                        separatorBefore: true,
                                        onSelect: () => {
                                            setDeleteTarget(backup)
                                        },
                                        disabled: busy,
                                    },
                                ]
                                return actions
                            }}
                            rowActionsLabel={(backup) =>
                                `Actions for the platform database backup from ${backup.createdAt}`
                            }
                        />
                    </Panel>
                </>
            )}

            <ConfirmDialog
                open={downloadTarget !== null}
                onOpenChange={(open) => {
                    if (!open) setDownloadTarget(null)
                }}
                title={
                    downloadTarget === null
                        ? 'Download platform database backup?'
                        : `Download the backup from ${new Date(downloadTarget.createdAt).toLocaleString()}?`
                }
                consequence={
                    downloadTarget === null
                        ? 'The dump is downloaded to this browser.'
                        : `${copySourceLabel(backupReadSource(downloadTarget))}. The dump contains every platform table and must be treated as a secret. Downloads are limited to 64 MiB; a larger archive is refused.`
                }
                confirmLabel="Download archive"
                destructive={false}
                pending={download.pending}
                onConfirm={async () => {
                    if (downloadTarget === null) return
                    await download.mutateAsync(downloadTarget.id)
                    setDownloadTarget(null)
                }}
            >
                <p className="text-muted-foreground text-sm">
                    The browser saves the file. Anyone who can read it can read
                    every row of the platform database, including credentials
                    the platform stores.
                </p>
            </ConfirmDialog>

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
                        : `pg_restore --clean --if-exists overwrites the platform database '${restoreTarget.database}'. Data written after this backup is lost; the platform may be unusable until the restore finishes. This cannot be undone. The schema and migration state are rolled back to this backup, so run migrations or upgrade after the restore. The restore runs inside the request and can outlive a timeout, so do not retry until you check the platform. The archive records only the database name, so confirm it belongs to this platform: a same-named backup from another environment would overwrite this one.`
                }
                confirmPhrase={restoreTarget?.database}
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
                {restoreTarget === null ? null : (
                    <p className="text-muted-foreground text-sm">
                        {copySourceLabel(backupReadSource(restoreTarget))}.
                        Every service that holds a database connection may need
                        a restart after the restore. Do this only during a
                        maintenance window.
                    </p>
                )}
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
                consequence={
                    deleteTarget !== null && deleteTarget.source === 'remote'
                        ? 'The archive is removed from the configured destinations; this row has no local archive. The platform database is not changed.'
                        : 'The local archive and metadata are removed; deletion is requested from the configured primary and secondary destinations. The platform database is not changed.'
                }
                confirmPhrase={deleteTarget?.database}
                confirmLabel="Delete backup"
                pending={remove.pending}
                onConfirm={async () => {
                    if (deleteTarget === null) return
                    await remove.mutateAsync(deleteTarget.id)
                    setDeleteTarget(null)
                }}
            >
                <p className="text-muted-foreground text-sm">
                    The server does not report per-destination results: a copy
                    remains when the destination refuses the delete. Check the
                    destination after deleting.
                </p>
            </ConfirmDialog>
        </PageFrame>
    )
}
