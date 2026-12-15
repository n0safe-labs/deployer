'use client'

import type {
    DatabaseBackupScheduleDestination,
    DatabaseBackupScheduleDetail,
} from '@deployer/bff-contracts'
import {
    errorMessage,
    Field,
    FormSheet,
    InlineAlert,
    rules,
    Select,
    Switch,
    TextInput,
    useFormState,
} from '@deployer/ui/dashboard'

import { databaseCopy } from '@/domains/databases/copy'
import {
    useCreateDatabaseBackupSchedule,
    useUpdateDatabaseBackupSchedule,
} from '@/domains/databases/hooks'
import { backupSchedulePausedBy } from '@/domains/databases/models/backup-model'

function initialValues(schedule: DatabaseBackupScheduleDetail | null) {
    return {
        cron: schedule?.cron ?? '0 3 * * *',
        enabled: schedule?.enabled ?? true,
        retentionCount: String(schedule?.retentionCount ?? 7),
        retentionDays: String(schedule?.retentionDays ?? 0),
        maxStorageBytes: String(schedule?.maxStorageBytes ?? 0),
        destination: schedule?.destination ?? 'local',
    }
}

/**
 * Add a cron schedule, or edit one in place. The runtime owns the scheduler,
 * retention and destinations; this sheet only sends the stored fields back.
 */
export function BackupScheduleSheet({
    databaseId,
    schedule = null,
    open,
    onOpenChange,
}: {
    databaseId: string
    /** The schedule to edit; omitted/`null` creates a new one. */
    schedule?: DatabaseBackupScheduleDetail | null
    open: boolean
    onOpenChange: (open: boolean) => void
}) {
    const copy = databaseCopy.backup.schedule
    const editing = schedule !== null
    const create = useCreateDatabaseBackupSchedule()
    const update = useUpdateDatabaseBackupSchedule()
    const pending = editing ? update.pending : create.pending
    const error = editing ? update.error : create.error
    const form = useFormState({
        initial: initialValues(schedule),
        rules: {
            cron: [
                rules.required('Enter a cron expression'),
                rules.cron('Use five cron fields, like 0 3 * * *'),
            ],
            retentionCount: [rules.intBetween(1, 365, 'Use 1 to 365 backups')],
            retentionDays: [rules.intBetween(0, 3650, 'Use 0 to 3650 days')],
        },
        validate: (values) => {
            const max = values.maxStorageBytes.trim()
            if (max === '') {
                return {
                    maxStorageBytes: 'Enter 0 for no cap, or a byte count',
                }
            }
            if (!/^\d+$/.test(max) || !Number.isSafeInteger(Number(max))) {
                return {
                    maxStorageBytes:
                        'Enter a whole number of bytes, or 0 for no cap',
                }
            }
            return {}
        },
    })

    function close(): void {
        form.reset()
        onOpenChange(false)
    }

    return (
        <FormSheet
            open={open}
            onOpenChange={(next) => {
                if (!next) close()
            }}
            title={editing ? copy.editTitle : 'Add backup schedule'}
            description={
                editing
                    ? copy.editDescription
                    : 'The runtime evaluates the cron in UTC and keeps the newest backups by count and age. A manual Back up now uses the same engine without a schedule.'
            }
            submitLabel={editing ? copy.editSubmit : 'Add schedule'}
            pending={pending}
            error={error ? errorMessage(error) : undefined}
            onSubmit={form.submit((values) => {
                const body = {
                    cron: values.cron.trim(),
                    enabled: values.enabled,
                    retentionCount: Number(values.retentionCount),
                    retentionDays: Number(values.retentionDays),
                    maxStorageBytes: Number(values.maxStorageBytes),
                    destination:
                        values.destination as DatabaseBackupScheduleDestination,
                }
                if (schedule === null) {
                    create.mutate({ databaseId, ...body }, { onSuccess: close })
                    return
                }
                update.mutate(
                    { scheduleId: schedule.id, input: body },
                    { onSuccess: close }
                )
            })}
        >
            {schedule === null || schedule.pausedAt === null ? null : (
                <InlineAlert tone="warn" title={copy.pausedTitle}>
                    {copy.pausedHint(backupSchedulePausedBy(schedule))}
                </InlineAlert>
            )}

            <Field
                label="Cron expression"
                hint="Five fields: minute hour day-of-month month day-of-week. The runtime evaluates it in UTC."
                error={form.error('cron')}
                required
            >
                <TextInput
                    {...form.bind('cron')}
                    mono
                    autoComplete="off"
                    placeholder="0 3 * * *"
                />
            </Field>

            <Switch
                checked={form.values.enabled}
                onCheckedChange={(enabled) => {
                    form.set('enabled', enabled)
                }}
                label="Enabled"
                description="Disabled schedules keep their settings and stop creating backups."
            />

            <div className="grid gap-4 sm:grid-cols-2">
                <Field
                    label="Keep backups"
                    hint="1–365. The runtime also keeps the newest backup."
                    error={form.error('retentionCount')}
                    required
                >
                    <TextInput
                        {...form.bind('retentionCount')}
                        type="number"
                        inputMode="numeric"
                        min={1}
                        max={365}
                    />
                </Field>
                <Field
                    label="Keep days"
                    hint="0–3650. 0 means no age limit beyond the count."
                    error={form.error('retentionDays')}
                    required
                >
                    <TextInput
                        {...form.bind('retentionDays')}
                        type="number"
                        inputMode="numeric"
                        min={0}
                        max={3650}
                    />
                </Field>
            </div>

            <Field
                label="Max storage (bytes)"
                hint="0 means no storage cap. The runtime refuses to keep more than this when set."
                error={form.error('maxStorageBytes')}
                required
            >
                <TextInput
                    {...form.bind('maxStorageBytes')}
                    type="number"
                    inputMode="numeric"
                    min={0}
                />
            </Field>

            <Field
                label={copy.destinationLabel}
                hint={copy.destinationHint}
                required
            >
                <Select
                    value={form.values.destination}
                    onValueChange={(value) => {
                        form.set(
                            'destination',
                            value as DatabaseBackupScheduleDestination
                        )
                    }}
                    options={[
                        {
                            value: 'local',
                            label: copy.destinationLocal,
                            description: copy.destinationLocalDescription,
                        },
                        {
                            value: 's3',
                            label: copy.destinationS3,
                            description: copy.destinationS3Description,
                        },
                    ]}
                />
            </Field>
        </FormSheet>
    )
}
