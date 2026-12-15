'use client'

import {
    CalendarPlus,
    DatabaseBackup,
    Pause,
    Pencil,
    Play,
    ShieldCheck,
} from 'lucide-react'
import { useState } from 'react'

import type {
    DatabaseBackupExecutionDetail,
    DatabaseBackupScheduleDetail,
    DatabaseBackupScheduleEvent,
} from '@deployer/bff-contracts'
import type { ManagedDatabase } from '@deployer/contracts-entities'
import {
    Banner,
    Bytes,
    Button,
    ConfirmDialog,
    DataTable,
    EmptyState,
    Field,
    Panel,
    ReadError,
    StatusMark,
    TextInput,
    Time,
    type DataTableColumn,
} from '@deployer/ui/dashboard'

import { databaseCopy } from '@/domains/databases/copy'
import { BackupDestinationPanel } from '@/domains/databases/components/backup-destination-panel'
import {
    useDatabaseBackupExecutions,
    useDatabaseBackupScheduleEvents,
    useDatabaseBackupSchedules,
    useDeleteDatabaseBackupSchedule,
    useDrillDatabaseBackup,
    usePauseDatabaseBackupSchedule,
    useResumeDatabaseBackupSchedule,
    useRunDatabaseBackup,
} from '@/domains/databases/hooks'
import {
    backupDestinationLabel,
    backupRemoteError,
    backupRemoteLocation,
    backupRemoteMark,
    backupSchedulePausedBy,
    backupScheduleState,
} from '@/domains/databases/models/backup-model'
import {
    backupDrillDetail,
    backupDrillStatus,
    backupExecutionStatus,
    shortHash,
} from '@/domains/databases/model'
import { AppLink } from '@/lib/nav/app-link'
import { Backups } from '@/routes'

import { BackupScheduleSheet } from '../backup-schedule-sheet'

const scheduleColumns: DataTableColumn<DatabaseBackupScheduleDetail>[] = [
    {
        id: 'cron',
        header: 'Cron',
        primary: true,
        cell: (schedule) => (
            <span className="font-mono text-sm">{schedule.cron}</span>
        ),
    },
    {
        id: 'destination',
        header: databaseCopy.backup.schedule.destinationColumn,
        hideBelow: 'md',
        cell: (schedule) => backupDestinationLabel(schedule.destination),
    },
    {
        id: 'enabled',
        header: 'State',
        cell: (schedule) => {
            const mark = backupScheduleState(schedule)
            const pausedBy = backupSchedulePausedBy(schedule)
            return (
                <span className="flex flex-col gap-1">
                    <StatusMark tone={mark.tone} word={mark.word} />
                    {pausedBy === null ? null : (
                        <span className="text-muted-foreground text-xs">
                            {pausedBy}
                            {schedule.pausedAt === null ? null : (
                                <>
                                    {' · '}
                                    <Time
                                        value={schedule.pausedAt}
                                        mode="absolute"
                                    />
                                </>
                            )}
                        </span>
                    )}
                </span>
            )
        },
    },
    {
        id: 'retention',
        header: 'Retention',
        cell: (schedule) =>
            `${String(schedule.retentionCount)} backups · ${String(
                schedule.retentionDays
            )} days`,
    },
    {
        id: 'storage',
        header: 'Max storage',
        align: 'end',
        hideBelow: 'md',
        cell: (schedule) =>
            schedule.maxStorageBytes === 0 ? (
                'No cap'
            ) : (
                <Bytes value={schedule.maxStorageBytes} />
            ),
    },
    {
        id: 'lastRunAt',
        header: 'Last run',
        hideBelow: 'lg',
        cell: (schedule) =>
            schedule.lastRunAt === null ? (
                <span className="text-muted-foreground">Never</span>
            ) : (
                <Time value={schedule.lastRunAt} />
            ),
    },
    {
        id: 'nextRunAt',
        header: 'Next run',
        hideBelow: 'lg',
        cell: (schedule) =>
            schedule.nextRunAt === null ? (
                <span className="text-muted-foreground">—</span>
            ) : (
                <Time value={schedule.nextRunAt} />
            ),
    },
]

const executionColumns: DataTableColumn<DatabaseBackupExecutionDetail>[] = [
    {
        id: 'startedAt',
        header: 'Started',
        primary: true,
        cell: (execution) => <Time value={execution.startedAt} />,
    },
    {
        id: 'status',
        header: 'Status',
        cell: (execution) => (
            <StatusMark {...backupExecutionStatus(execution.status)} />
        ),
    },
    {
        id: 'destination',
        header: databaseCopy.backup.execution.destinationColumn,
        hideBelow: 'md',
        cell: (execution) => backupDestinationLabel(execution.destination),
    },
    {
        id: 'offsite',
        header: databaseCopy.backup.execution.offsiteColumn,
        hideBelow: 'lg',
        cell: (execution) => {
            const mark = backupRemoteMark(execution.remote)
            const location = backupRemoteLocation(execution.remote)
            const error = backupRemoteError(execution.remote)
            const secondary = backupRemoteMark(execution.secondary)
            const secondaryLocation = backupRemoteLocation(execution.secondary)
            const secondaryError = backupRemoteError(execution.secondary)
            const showSecondary =
                execution.secondary.status !== 'not-configured'
            return (
                <span className="flex flex-col gap-0.5">
                    <span className="flex flex-wrap items-center gap-2">
                        <span className="text-muted-foreground text-xs">
                            {databaseCopy.backup.destination.primary}
                        </span>
                        <StatusMark tone={mark.tone} word={mark.word} />
                    </span>
                    {location === null ? null : (
                        <span className="font-mono text-xs break-all">
                            {location}
                        </span>
                    )}
                    {error === null ? null : (
                        <span className="text-fault text-xs">{error}</span>
                    )}
                    {showSecondary ? (
                        <span className="flex flex-col gap-0.5">
                            <span className="flex flex-wrap items-center gap-2">
                                <span className="text-muted-foreground text-xs">
                                    {databaseCopy.backup.destination.secondary}
                                </span>
                                <StatusMark
                                    tone={secondary.tone}
                                    word={secondary.word}
                                />
                            </span>
                            {secondaryLocation === null ? null : (
                                <span className="font-mono text-xs break-all">
                                    {secondaryLocation}
                                </span>
                            )}
                            {secondaryError === null ? null : (
                                <span className="text-fault text-xs">
                                    {secondaryError}
                                </span>
                            )}
                        </span>
                    ) : null}
                </span>
            )
        },
    },
    {
        id: 'finishedAt',
        header: 'Finished',
        hideBelow: 'sm',
        cell: (execution) =>
            execution.finishedAt === null ? (
                <span className="text-muted-foreground">Running</span>
            ) : (
                <Time value={execution.finishedAt} />
            ),
    },
    {
        id: 'size',
        header: 'Size',
        align: 'end',
        cell: (execution) => <Bytes value={execution.sizeBytes} />,
    },
    {
        id: 'checksum',
        header: 'SHA-256',
        hideBelow: 'md',
        cell: (execution) => (
            <span className="font-mono text-xs">
                {shortHash(execution.checksum)}
            </span>
        ),
    },
    {
        id: 'drill',
        header: 'Restore drill',
        hideBelow: 'lg',
        cell: (execution) => {
            const mark = backupDrillStatus(execution.lastDrill)
            const detail = backupDrillDetail(execution.lastDrill)
            return (
                <span className="flex flex-col gap-1">
                    <StatusMark tone={mark.tone} word={mark.word} />
                    {detail === null ? null : (
                        <span className="text-muted-foreground text-xs">
                            {detail}
                        </span>
                    )}
                    {execution.lastDrill?.status === 'failed' ? (
                        <span className="text-fault text-xs">
                            {execution.lastDrill.message}
                        </span>
                    ) : null}
                </span>
            )
        },
    },
    {
        id: 'error',
        header: 'Detail',
        hideBelow: 'lg',
        cell: (execution) =>
            execution.error === null ? (
                <span className="text-muted-foreground">—</span>
            ) : (
                <span className="text-fault text-sm">{execution.error}</span>
            ),
    },
]

const eventColumns: DataTableColumn<DatabaseBackupScheduleEvent>[] = [
    {
        id: 'kind',
        header: databaseCopy.backup.schedule.fields.kind,
        primary: true,
        cell: (event) => databaseCopy.backup.schedule.eventKinds[event.kind],
    },
    {
        id: 'summary',
        header: databaseCopy.backup.schedule.fields.summary,
        cell: (event) => event.summary,
    },
    {
        id: 'cron',
        header: databaseCopy.backup.schedule.fields.cron,
        hideBelow: 'sm',
        cell: (event) => (
            <span className="font-mono text-xs">{event.cron}</span>
        ),
    },
    {
        id: 'actor',
        header: databaseCopy.backup.schedule.fields.actor,
        hideBelow: 'md',
        cell: (event) => event.actor ?? databaseCopy.common.systemActor,
    },
    {
        id: 'createdAt',
        header: databaseCopy.backup.schedule.fields.at,
        align: 'end',
        cell: (event) => <Time value={event.createdAt} />,
    },
]

/**
 * Backup schedules and the executions they (or a manual run) produced.
 *
 * A schedule is a cron plus retention and a destination; the runtime's
 * scheduler does the work. A manual run is a POST and returns the execution the
 * runtime recorded, success or failure. These artifacts are for verification
 * and export: the runtime has no in-product restore from a managed-backup
 * execution in this build.
 */
export function BackupsTab({ database }: { database: ManagedDatabase }) {
    const databaseId = database.id
    const copy = databaseCopy.backup.schedule
    const schedules = useDatabaseBackupSchedules(databaseId)
    const executions = useDatabaseBackupExecutions(databaseId)
    const events = useDatabaseBackupScheduleEvents(databaseId)
    const run = useRunDatabaseBackup()
    const drill = useDrillDatabaseBackup()
    const remove = useDeleteDatabaseBackupSchedule()
    const pause = usePauseDatabaseBackupSchedule()
    const resume = useResumeDatabaseBackupSchedule()
    const [scheduleOpen, setScheduleOpen] = useState(false)
    const [sheetSchedule, setSheetSchedule] =
        useState<DatabaseBackupScheduleDetail | null>(null)
    const [deleteTarget, setDeleteTarget] =
        useState<DatabaseBackupScheduleDetail | null>(null)
    const [pauseTarget, setPauseTarget] =
        useState<DatabaseBackupScheduleDetail | null>(null)
    const [pauseReason, setPauseReason] = useState('')

    const scheduleRows = schedules.data?.data ?? []
    const executionRows = executions.data?.data ?? []
    const eventRows = events.data?.data ?? []

    return (
        <div className="space-y-6">
            <Banner
                tone="info"
                action={
                    <span className="flex flex-wrap items-center gap-2">
                        <Button asChild variant="secondary" size="sm">
                            <AppLink href="?tab=pitr">Use PITR</AppLink>
                        </Button>
                        <Button asChild variant="quiet" size="sm">
                            <AppLink href={Backups()}>
                                Platform control-plane backups
                            </AppLink>
                        </Button>
                    </span>
                }
            >
                These backups are artifacts for verification and export; this
                screen cannot restore a managed database. Use PITR for Postgres;
                there is no in-product restore for the other engines.
            </Banner>

            <BackupDestinationPanel databaseId={databaseId} />

            <Panel
                title="Backup schedules"
                meta={`${String(scheduleRows.length)} ${
                    scheduleRows.length === 1 ? 'schedule' : 'schedules'
                }`}
                description="Cron schedules are evaluated in UTC by the runtime's scheduler. Retention keeps the newest backups by count and age; a storage cap of 0 means no cap. A manual dump runs inside the request; if the screen times out, refresh the executions before retrying."
                actions={
                    <>
                        <Button
                            variant="secondary"
                            size="sm"
                            loading={run.pending}
                            disabled={database.status !== 'running'}
                            onClick={() => {
                                run.mutate({ databaseId })
                            }}
                        >
                            <DatabaseBackup aria-hidden />
                            Back up now
                        </Button>
                        <Button
                            variant="primary"
                            size="sm"
                            onClick={() => {
                                setSheetSchedule(null)
                                setScheduleOpen(true)
                            }}
                        >
                            <CalendarPlus aria-hidden />
                            Add schedule
                        </Button>
                    </>
                }
            >
                {database.status === 'running' ? null : (
                    <p className="text-muted-foreground px-4 py-3 text-sm">
                        Back up now is disabled because the runtime reports this
                        database as {database.status}; a manual dump needs the
                        running lifecycle state.
                    </p>
                )}
                {schedules.isError && schedules.data === undefined ? (
                    <ReadError
                        what="the backup schedules"
                        onRetry={() => {
                            void schedules.refetch()
                        }}
                    />
                ) : (
                    <DataTable
                        caption="Backup schedules"
                        rows={scheduleRows}
                        getRowId={(schedule) => schedule.id}
                        columns={scheduleColumns}
                        loading={schedules.isLoading}
                        maxHeight="none"
                        empty={
                            <EmptyState
                                title="No backup schedule"
                                hint="Add a cron schedule, or run a one-off backup with Back up now. The runtime writes each artifact to its backup directory (DATABASE_BACKUP_DIR when the deployment sets one, otherwise storage/backups on the runtime host)."
                            />
                        }
                        rowActions={(schedule) => {
                            const controls =
                                schedule.pausedAt === null
                                    ? [
                                          {
                                              label: copy.pauseAction,
                                              icon: <Pause aria-hidden />,
                                              disabled: pause.pending,
                                              onSelect: () => {
                                                  setPauseReason('')
                                                  setPauseTarget(schedule)
                                              },
                                          },
                                      ]
                                    : [
                                          {
                                              label: copy.resumeAction,
                                              icon: <Play aria-hidden />,
                                              disabled: resume.pending,
                                              onSelect: () => {
                                                  resume.mutate({
                                                      scheduleId: schedule.id,
                                                  })
                                              },
                                          },
                                      ]
                            return [
                                {
                                    label: copy.editAction,
                                    icon: <Pencil aria-hidden />,
                                    onSelect: () => {
                                        setSheetSchedule(schedule)
                                        setScheduleOpen(true)
                                    },
                                },
                                ...controls,
                                {
                                    label: 'Run with this schedule',
                                    icon: <Play aria-hidden />,
                                    disabled:
                                        run.pending ||
                                        database.status !== 'running',
                                    onSelect: () => {
                                        run.mutate({
                                            databaseId,
                                            scheduleId: schedule.id,
                                        })
                                    },
                                },
                                {
                                    label: 'Delete schedule…',
                                    tone: 'danger' as const,
                                    separatorBefore: true,
                                    onSelect: () => {
                                        setDeleteTarget(schedule)
                                    },
                                },
                            ]
                        }}
                        rowActionsLabel={(schedule) =>
                            `Actions for the schedule ${schedule.cron}`
                        }
                    />
                )}
            </Panel>

            <Panel
                title="Backup executions"
                meta={`${String(executionRows.length)} most recent`}
                description="Newest first. A failed execution carries the runtime's own safe sentence; the password is never part of it. Restore drills are not supported for Redis: the runtime refuses a Redis drill because an RDB snapshot has no logical scratch-database path."
            >
                <p className="text-muted-foreground px-4 pt-4 text-sm">
                    {databaseCopy.backup.execution.offsiteNote}
                </p>
                {executions.isError && executions.data === undefined ? (
                    <ReadError
                        what="the backup executions"
                        onRetry={() => {
                            void executions.refetch()
                        }}
                    />
                ) : (
                    <DataTable
                        caption="Backup executions"
                        rows={executionRows}
                        getRowId={(execution) => execution.id}
                        columns={executionColumns}
                        loading={executions.isLoading}
                        maxHeight="none"
                        empty={
                            <EmptyState
                                title="No backup execution yet"
                                hint="Schedules and manual runs appear here once the runtime records one. A failed run keeps its error so you can see what stopped it."
                            />
                        }
                        rowActions={(execution) => [
                            {
                                label: 'Verify backup',
                                icon: <ShieldCheck aria-hidden />,
                                disabled:
                                    execution.status !== 'succeeded' ||
                                    database.engine === 'redis' ||
                                    drill.pending,
                                onSelect: () => {
                                    drill.mutate({
                                        databaseId,
                                        executionId: execution.id,
                                    })
                                },
                            },
                        ]}
                        rowActionsLabel={(execution) =>
                            `Actions for the backup started ${execution.startedAt.toISOString()}`
                        }
                    />
                )}
            </Panel>

            {events.isError && events.data === undefined ? (
                <Panel title={copy.historyTitle}>
                    <ReadError
                        what={copy.historyReadWhat}
                        onRetry={() => {
                            void events.refetch()
                        }}
                    />
                </Panel>
            ) : eventRows.length === 0 ? null : (
                <Panel
                    title={copy.historyTitle}
                    meta={copy.historyMeta(eventRows.length)}
                    description={copy.historyDescription}
                >
                    <DataTable
                        caption={copy.historyTitle}
                        rows={eventRows}
                        getRowId={(event) => event.id}
                        columns={eventColumns}
                        loading={events.isLoading}
                        maxHeight="none"
                    />
                </Panel>
            )}

            <BackupScheduleSheet
                key={sheetSchedule?.id ?? 'create'}
                databaseId={databaseId}
                schedule={sheetSchedule}
                open={scheduleOpen}
                onOpenChange={(open) => {
                    setScheduleOpen(open)
                    if (!open) setSheetSchedule(null)
                }}
            />

            <ConfirmDialog
                open={deleteTarget !== null}
                onOpenChange={(open) => {
                    if (!open) setDeleteTarget(null)
                }}
                title={
                    deleteTarget === null
                        ? 'Delete backup schedule?'
                        : `Delete the schedule ${deleteTarget.cron}?`
                }
                consequence="The runtime stops scheduling this backup. Archives it already produced are not deleted."
                confirmLabel="Delete schedule"
                pending={remove.pending}
                onConfirm={async () => {
                    if (deleteTarget === null) return
                    await remove.mutateAsync(deleteTarget.id)
                    setDeleteTarget(null)
                }}
            />

            <ConfirmDialog
                open={pauseTarget !== null}
                onOpenChange={(open) => {
                    if (!open) {
                        setPauseTarget(null)
                        setPauseReason('')
                    }
                }}
                title={
                    pauseTarget === null
                        ? copy.pauseAction
                        : copy.pauseTitle(pauseTarget.cron)
                }
                consequence={copy.pauseConsequence}
                confirmLabel={copy.pauseConfirm}
                destructive={false}
                pending={pause.pending}
                onConfirm={async () => {
                    if (pauseTarget === null) return
                    const reason = pauseReason.trim()
                    await pause.mutateAsync({
                        scheduleId: pauseTarget.id,
                        ...(reason === '' ? {} : { reason }),
                    })
                    setPauseTarget(null)
                    setPauseReason('')
                }}
            >
                <Field
                    label={copy.pauseReasonLabel}
                    hint={copy.pauseReasonHint}
                >
                    <TextInput
                        value={pauseReason}
                        onChange={(event) => {
                            setPauseReason(event.target.value)
                        }}
                        maxLength={200}
                    />
                </Field>
            </ConfirmDialog>
        </div>
    )
}
