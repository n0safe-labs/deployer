'use client'

import { CalendarPlus, DatabaseBackup, Play, ShieldCheck } from 'lucide-react'
import { useState } from 'react'

import type { DatabaseBackupExecutionDetail } from '@deployer/bff-contracts'
import type { DatabaseBackupSchedule } from '@deployer/contracts-entities'
import {
    Bytes,
    Button,
    ConfirmDialog,
    DataTable,
    EmptyState,
    Panel,
    ReadError,
    StatusMark,
    Time,
    type DataTableColumn,
} from '@deployer/ui/dashboard'

import {
    useDatabaseBackupExecutions,
    useDatabaseBackupSchedules,
    useDeleteDatabaseBackupSchedule,
    useDrillDatabaseBackup,
    useRunDatabaseBackup,
} from '@/domains/databases/hooks'
import {
    backupDrillDetail,
    backupDrillStatus,
    backupExecutionStatus,
    backupScheduleEnabled,
    shortHash,
} from '@/domains/databases/model'

import { BackupScheduleSheet } from './backup-schedule-sheet'

const scheduleColumns: DataTableColumn<DatabaseBackupSchedule>[] = [
    {
        id: 'cron',
        header: 'Cron',
        primary: true,
        cell: (schedule) => (
            <span className="font-mono text-sm">{schedule.cron}</span>
        ),
    },
    {
        id: 'enabled',
        header: 'State',
        cell: (schedule) => (
            <StatusMark {...backupScheduleEnabled(schedule.enabled)} />
        ),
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

/**
 * Backup schedules and the executions they (or a manual run) produced.
 *
 * A schedule is a cron plus retention; the runtime's scheduler does the work. A manual
 * run is a POST and returns the execution the runtime recorded, success or failure.
 */
export function BackupsTab({ databaseId }: { databaseId: string }) {
    const schedules = useDatabaseBackupSchedules(databaseId)
    const executions = useDatabaseBackupExecutions(databaseId)
    const run = useRunDatabaseBackup()
    const drill = useDrillDatabaseBackup()
    const remove = useDeleteDatabaseBackupSchedule()
    const [scheduleOpen, setScheduleOpen] = useState(false)
    const [deleteTarget, setDeleteTarget] =
        useState<DatabaseBackupSchedule | null>(null)

    const scheduleRows = schedules.data?.data ?? []
    const executionRows = executions.data?.data ?? []

    return (
        <div className="space-y-6">
            <Panel
                title="Backup schedules"
                meta={`${String(scheduleRows.length)} ${
                    scheduleRows.length === 1 ? 'schedule' : 'schedules'
                }`}
                description="Cron schedules run on the runtime's clock. Retention keeps the newest backups by count and age; a storage cap of 0 means no cap."
                actions={
                    <>
                        <Button
                            variant="secondary"
                            size="sm"
                            loading={run.pending}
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
                                setScheduleOpen(true)
                            }}
                        >
                            <CalendarPlus aria-hidden />
                            Add schedule
                        </Button>
                    </>
                }
            >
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
                                hint="Add a cron schedule, or run a one-off backup with Back up now. The runtime writes the artifact to its archive volume."
                            />
                        }
                        rowActions={(schedule) => [
                            {
                                label: 'Run with this schedule',
                                icon: <Play aria-hidden />,
                                disabled: run.pending,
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
                        ]}
                        rowActionsLabel={(schedule) =>
                            `Actions for the schedule ${schedule.cron}`
                        }
                    />
                )}
            </Panel>

            <Panel
                title="Backup executions"
                meta={`${String(executionRows.length)} most recent`}
                description="Newest first. A failed execution carries the runtime's own safe sentence; the password is never part of it."
            >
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

            <BackupScheduleSheet
                databaseId={databaseId}
                open={scheduleOpen}
                onOpenChange={setScheduleOpen}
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
        </div>
    )
}
