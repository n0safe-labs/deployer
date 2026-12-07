'use client'

import {
    errorMessage,
    Field,
    FormSheet,
    rules,
    Switch,
    TextInput,
    useFormState,
} from '@deployer/ui/dashboard'

import { useCreateDatabaseBackupSchedule } from '@/domains/databases/hooks'

/** Add a cron schedule. The runtime owns the scheduler, retention and destinations. */
export function BackupScheduleSheet({
    databaseId,
    open,
    onOpenChange,
}: {
    databaseId: string
    open: boolean
    onOpenChange: (open: boolean) => void
}) {
    const create = useCreateDatabaseBackupSchedule()
    const form = useFormState({
        initial: {
            cron: '0 3 * * *',
            enabled: true,
            retentionCount: '7',
            retentionDays: '0',
            maxStorageBytes: '0',
        },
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
            title="Add backup schedule"
            description="The runtime runs the schedule on its own clock and keeps the newest backups by count and age. A manual Back up now uses the same engine without a schedule."
            submitLabel="Add schedule"
            pending={create.pending}
            error={create.error ? errorMessage(create.error) : undefined}
            onSubmit={form.submit((values) => {
                create.mutate(
                    {
                        databaseId,
                        cron: values.cron.trim(),
                        enabled: values.enabled,
                        retentionCount: Number(values.retentionCount),
                        retentionDays: Number(values.retentionDays),
                        maxStorageBytes: Number(values.maxStorageBytes),
                    },
                    { onSuccess: close }
                )
            })}
        >
            <Field
                label="Cron expression"
                hint="Five fields: minute hour day-of-month month day-of-week. The runtime reads it as written."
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
        </FormSheet>
    )
}
