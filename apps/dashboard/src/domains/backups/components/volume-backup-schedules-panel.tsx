'use client'

import { useState } from 'react'

import type { ServiceVolumeBackupSchedule } from '@deployer/bff-contracts'
import {
    Button,
    DataTable,
    EmptyState,
    Field,
    InlineAlert,
    Panel,
    ReadError,
    StatusMark,
    TextInput,
    Time,
    errorMessage,
    formatBytes,
    type DataTableColumn,
} from '@deployer/ui/dashboard'

import { databaseCopy } from '@/domains/databases/copy'
import {
    useCreateVolumeBackupSchedule,
    useDeleteVolumeBackupSchedule,
    useRunVolumeBackupSchedule,
    useUpdateVolumeBackupSchedule,
    useVolumeBackupScheduleRuns,
    useVolumeBackupSchedules,
} from '@/domains/databases/hooks'

import { volumeScheduleNextRun, volumeScheduleStatusMark } from '../model'

export function VolumeBackupSchedulesPanel() {
    const copy = databaseCopy.volumeSchedule
    const query = useVolumeBackupSchedules()
    const create = useCreateVolumeBackupSchedule()
    const update = useUpdateVolumeBackupSchedule()
    const remove = useDeleteVolumeBackupSchedule()
    const run = useRunVolumeBackupSchedule()
    const [serviceId, setServiceId] = useState('')
    const [volumeName, setVolumeName] = useState('')
    const [cron, setCron] = useState('0 3 * * *')
    const [retention, setRetention] = useState('7')
    const [selected, setSelected] =
        useState<ServiceVolumeBackupSchedule | null>(null)
    const runs = useVolumeBackupScheduleRuns(
        selected?.id ?? '',
        selected !== null
    )
    const rows = query.data?.data ?? []
    const scheduleError =
        create.error !== null
            ? errorMessage(create.error)
            : update.error !== null
              ? errorMessage(update.error)
              : remove.error !== null
                ? errorMessage(remove.error)
                : run.error !== null
                  ? errorMessage(run.error)
                  : null

    const columns: DataTableColumn<ServiceVolumeBackupSchedule>[] = [
        {
            id: 'volumeName',
            header: copy.fields.volume,
            primary: true,
            cell: (schedule) => (
                <span className="font-mono text-xs">{schedule.volumeName}</span>
            ),
        },
        {
            id: 'serviceId',
            header: copy.fields.service,
            hideBelow: 'md',
            cell: (schedule) => (
                <span className="font-mono text-xs">{schedule.serviceId}</span>
            ),
        },
        {
            id: 'cron',
            header: copy.fields.cron,
            cell: (schedule) => (
                <span className="font-mono text-sm">{schedule.cron}</span>
            ),
        },
        {
            id: 'enabled',
            header: copy.fields.enabled,
            cell: (schedule) => (
                <StatusMark
                    tone={schedule.enabled ? 'live' : 'idle'}
                    word={
                        schedule.enabled
                            ? copy.enabledLabel
                            : copy.disabledLabel
                    }
                />
            ),
        },
        {
            id: 'retention',
            header: copy.fields.retention,
            cell: (schedule) => String(schedule.retention),
        },
        {
            id: 'lastRunAt',
            header: copy.fields.lastRunAt,
            hideBelow: 'sm',
            cell: (schedule) =>
                schedule.lastRunAt === null ? (
                    copy.notRecorded
                ) : (
                    <Time value={schedule.lastRunAt} />
                ),
        },
        {
            id: 'nextRunAt',
            header: copy.fields.nextRunAt,
            hideBelow: 'lg',
            cell: (schedule) => volumeScheduleNextRun(schedule),
        },
        {
            id: 'status',
            header: copy.fields.status,
            cell: (schedule) => (
                <span className="flex flex-col gap-0.5">
                    <StatusMark
                        {...volumeScheduleStatusMark(schedule.lastStatus)}
                    />
                    {schedule.lastError === null ? null : (
                        <span className="text-fault text-xs">
                            {schedule.lastError}
                        </span>
                    )}
                </span>
            ),
        },
    ]

    return (
        <Panel title={copy.title} description={copy.description}>
            <div className="space-y-4 p-4">
                {scheduleError === null ? null : (
                    <InlineAlert tone="danger" title={copy.formErrorTitle}>
                        {scheduleError}
                    </InlineAlert>
                )}
                <div className="grid gap-4 md:grid-cols-4">
                    <Field
                        label={copy.serviceIdLabel}
                        hint={copy.serviceIdHint}
                    >
                        <TextInput
                            value={serviceId}
                            onChange={(event) => {
                                setServiceId(event.target.value)
                            }}
                        />
                    </Field>
                    <Field
                        label={copy.volumeNameLabel}
                        hint={copy.volumeNameHint}
                    >
                        <TextInput
                            value={volumeName}
                            onChange={(event) => {
                                setVolumeName(event.target.value)
                            }}
                        />
                    </Field>
                    <Field label={copy.cronLabel} hint={copy.cronHint}>
                        <TextInput
                            value={cron}
                            onChange={(event) => {
                                setCron(event.target.value)
                            }}
                        />
                    </Field>
                    <Field
                        label={copy.retentionLabel}
                        hint={copy.retentionHint}
                    >
                        <TextInput
                            type="number"
                            value={retention}
                            onChange={(event) => {
                                setRetention(event.target.value)
                            }}
                        />
                    </Field>
                </div>
                <Button
                    variant="primary"
                    size="sm"
                    loading={create.pending}
                    disabled={
                        serviceId.trim() === '' ||
                        volumeName.trim() === '' ||
                        cron.trim() === ''
                    }
                    onClick={() => {
                        create.mutate({
                            serviceId: serviceId.trim(),
                            volumeName: volumeName.trim(),
                            cron: cron.trim(),
                            retention: Number(retention) || 7,
                            enabled: true,
                        })
                    }}
                >
                    {copy.addAction}
                </Button>
                {query.isError && query.data === undefined ? (
                    <ReadError
                        what={copy.readWhat}
                        onRetry={() => {
                            void query.refetch()
                        }}
                    />
                ) : (
                    <DataTable
                        caption={copy.title}
                        rows={rows}
                        getRowId={(schedule) => schedule.id}
                        loading={query.isLoading}
                        columns={columns}
                        maxHeight="none"
                        empty={
                            <EmptyState
                                title={copy.emptyTitle}
                                hint={copy.emptyHint}
                            />
                        }
                        rowActions={(schedule) => [
                            {
                                label: copy.runAction,
                                disabled: run.pending,
                                onSelect: () => {
                                    run.mutate(schedule.id)
                                },
                            },
                            {
                                label: schedule.enabled
                                    ? copy.disabledLabel
                                    : copy.enabledLabel,
                                disabled: update.pending,
                                onSelect: () => {
                                    update.mutate({
                                        scheduleId: schedule.id,
                                        patch: { enabled: !schedule.enabled },
                                    })
                                },
                            },
                            {
                                label: copy.showRunsAction,
                                onSelect: () => {
                                    setSelected(schedule)
                                },
                            },
                            {
                                label: copy.deleteAction,
                                tone: 'danger' as const,
                                separatorBefore: true,
                                onSelect: () => {
                                    remove.mutate(schedule.id)
                                    if (selected?.id === schedule.id) {
                                        setSelected(null)
                                    }
                                },
                            },
                        ]}
                        rowActionsLabel={(schedule) =>
                            copy.rowActionsLabel(schedule.volumeName)
                        }
                    />
                )}
                {selected === null ? null : (
                    <Panel
                        title={copy.runsFor(selected.volumeName)}
                        description={copy.runsDescription}
                    >
                        {runs.isError && runs.data === undefined ? (
                            <ReadError
                                what={copy.runsTitle}
                                onRetry={() => {
                                    void runs.refetch()
                                }}
                            />
                        ) : (
                            <DataTable
                                caption={copy.runsTitle}
                                rows={runs.data?.data ?? []}
                                getRowId={(item) => item.id}
                                columns={[
                                    {
                                        id: 'startedAt',
                                        header: copy.fields.startedAt,
                                        primary: true,
                                        cell: (item) => (
                                            <Time value={item.startedAt} />
                                        ),
                                    },
                                    {
                                        id: 'status',
                                        header: copy.fields.status,
                                        cell: (item) => (
                                            <StatusMark
                                                {...volumeScheduleStatusMark(
                                                    item.status
                                                )}
                                            />
                                        ),
                                    },
                                    {
                                        id: 'backupId',
                                        header: copy.fields.backupId,
                                        hideBelow: 'md',
                                        cell: (item) =>
                                            item.backupId ?? copy.notRecorded,
                                    },
                                    {
                                        id: 'size',
                                        header: copy.fields.size,
                                        align: 'end',
                                        cell: (item) =>
                                            formatBytes(item.sizeBytes),
                                    },
                                    {
                                        id: 'error',
                                        header: copy.fields.error,
                                        hideBelow: 'sm',
                                        cell: (item) =>
                                            item.error ?? copy.notRecorded,
                                    },
                                ]}
                                maxHeight="24rem"
                            />
                        )}
                    </Panel>
                )}
            </div>
        </Panel>
    )
}
