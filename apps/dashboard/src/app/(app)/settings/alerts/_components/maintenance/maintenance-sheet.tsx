'use client'

import { useState } from 'react'

import type {
    AlertMaintenanceScope,
    AlertMaintenanceWindow,
    AlertMaintenanceWindowCreate,
} from '@deployer/bff-contracts/modules/alerts'
import {
    Checkbox,
    Field,
    FormSheet,
    Select,
    Switch,
    TextInput,
    errorMessage,
} from '@deployer/ui/dashboard'

import { useCreateMaintenance, useUpdateMaintenance } from './maintenance-hooks'

const WEEKDAYS = [
    { value: 0, label: 'Sunday' },
    { value: 1, label: 'Monday' },
    { value: 2, label: 'Tuesday' },
    { value: 3, label: 'Wednesday' },
    { value: 4, label: 'Thursday' },
    { value: 5, label: 'Friday' },
    { value: 6, label: 'Saturday' },
] as const

const SCOPES = [
    { value: 'platform', label: 'Platform (everything)' },
    { value: 'project', label: 'One project' },
    { value: 'service', label: 'One service' },
    { value: 'node', label: 'One node' },
] as const

const ACTIONS = [
    {
        value: 'allow',
        label: 'Allow releases',
        description: 'Only silence alerts during the window.',
    },
    {
        value: 'queue',
        label: 'Queue releases',
        description: 'Hold a release until the window closes.',
    },
    {
        value: 'block',
        label: 'Block releases',
        description: 'Refuse a release while the window is active.',
    },
] as const

/** `2026-06-10T12:00:00.000Z` → the local `datetime-local` representation. */
function localInputValue(iso: string | null): string {
    if (iso === null) return ''
    const date = new Date(iso)
    if (!Number.isFinite(date.getTime())) return ''
    const offset = date.getTimezoneOffset() * 60_000
    return new Date(date.getTime() - offset).toISOString().slice(0, 16)
}

function isoValue(value: string): string | null {
    if (value.trim() === '') return null
    const date = new Date(value)
    return Number.isFinite(date.getTime()) ? date.toISOString() : null
}

export function MaintenanceSheet({
    window,
    onClose,
}: {
    /** Null adds a new window. */
    window: AlertMaintenanceWindow | null
    onClose: () => void
}) {
    const [name, setName] = useState(window?.name ?? '')
    const [scope, setScope] = useState<AlertMaintenanceScope>(
        window?.scope ?? 'platform'
    )
    const [projectId, setProjectId] = useState(window?.projectId ?? '')
    const [serviceId, setServiceId] = useState(window?.serviceId ?? '')
    const [nodeId, setNodeId] = useState(window?.nodeId ?? '')
    const [scheduleKind, setScheduleKind] = useState<'one_off' | 'recurring'>(
        window?.scheduleKind ?? 'one_off'
    )
    const [startsAt, setStartsAt] = useState(
        localInputValue(window?.startsAt ?? null)
    )
    const [endsAt, setEndsAt] = useState(
        localInputValue(window?.endsAt ?? null)
    )
    const [days, setDays] = useState<number[]>(window?.days ?? [])
    const [from, setFrom] = useState(window?.from ?? '00:00')
    const [to, setTo] = useState(window?.to ?? '00:00')
    const [timezone, setTimezone] = useState(window?.timezone ?? 'UTC')
    const [suppressNotifications, setSuppressNotifications] = useState(
        window?.suppressNotifications ?? true
    )
    const [deploymentAction, setDeploymentAction] = useState<
        'allow' | 'block' | 'queue'
    >(window?.deploymentAction ?? 'allow')
    const [enabled, setEnabled] = useState(window?.enabled ?? true)
    const [reason, setReason] = useState(window?.reason ?? '')

    const create = useCreateMaintenance(onClose)
    const update = useUpdateMaintenance(onClose)
    const pending = create.isPending || update.isPending
    const error = create.error ?? update.error ?? null

    const submit = (event: React.SyntheticEvent<HTMLFormElement>) => {
        event.preventDefault()
        const payload: AlertMaintenanceWindowCreate = {
            name: name.trim(),
            scope,
            projectId: scope === 'project' ? projectId.trim() || null : null,
            serviceId: scope === 'service' ? serviceId.trim() || null : null,
            nodeId: scope === 'node' ? nodeId.trim() || null : null,
            scheduleKind,
            startsAt: scheduleKind === 'one_off' ? isoValue(startsAt) : null,
            endsAt: scheduleKind === 'one_off' ? isoValue(endsAt) : null,
            days: scheduleKind === 'recurring' ? days : [],
            from,
            to,
            timezone: timezone.trim(),
            suppressNotifications,
            deploymentAction,
            enabled,
            reason: reason.trim() === '' ? null : reason.trim(),
        }
        if (window === null) create.mutate(payload)
        else update.mutate({ id: window.id, body: payload })
    }

    return (
        <FormSheet
            open
            onOpenChange={(open) => {
                if (!open) onClose()
            }}
            title={
                window === null
                    ? 'Add maintenance window'
                    : `Edit ${window.name}`
            }
            description="A window can silence alerts, hold or refuse releases, or both. Recurring ranges use the zone's wall clock, including daylight saving."
            submitLabel={window === null ? 'Add window' : 'Save window'}
            pending={pending}
            error={error === null ? undefined : errorMessage(error)}
            onSubmit={submit}
        >
            <div className="grid gap-4 sm:grid-cols-2">
                <Field label="Name" required>
                    <TextInput
                        value={name}
                        onChange={(event) => {
                            setName(event.target.value)
                        }}
                        placeholder="Database migration"
                        autoComplete="off"
                    />
                </Field>
                <Field
                    label="Scope"
                    hint="What the window covers. A platform window silences every project."
                    required
                >
                    <Select
                        value={scope}
                        onValueChange={(value) => {
                            setScope(value as AlertMaintenanceScope)
                        }}
                        options={[...SCOPES]}
                    />
                </Field>
                {scope === 'project' ? (
                    <Field label="Project id" required>
                        <TextInput
                            value={projectId}
                            onChange={(event) => {
                                setProjectId(event.target.value)
                            }}
                            autoComplete="off"
                        />
                    </Field>
                ) : null}
                {scope === 'service' ? (
                    <Field label="Service id" required>
                        <TextInput
                            value={serviceId}
                            onChange={(event) => {
                                setServiceId(event.target.value)
                            }}
                            autoComplete="off"
                        />
                    </Field>
                ) : null}
                {scope === 'node' ? (
                    <Field
                        label="Node id"
                        hint="The Swarm node id from the fleet inventory."
                        required
                    >
                        <TextInput
                            value={nodeId}
                            onChange={(event) => {
                                setNodeId(event.target.value)
                            }}
                            autoComplete="off"
                        />
                    </Field>
                ) : null}
                <Field label="Schedule" required>
                    <Select
                        value={scheduleKind}
                        onValueChange={(value) => {
                            setScheduleKind(value as 'one_off' | 'recurring')
                        }}
                        options={[
                            { value: 'one_off', label: 'One-off interval' },
                            { value: 'recurring', label: 'Recurring weekly' },
                        ]}
                    />
                </Field>
            </div>

            {scheduleKind === 'one_off' ? (
                <div className="grid gap-4 sm:grid-cols-2">
                    <Field label="Starts" required>
                        <TextInput
                            type="datetime-local"
                            value={startsAt}
                            onChange={(event) => {
                                setStartsAt(event.target.value)
                            }}
                        />
                    </Field>
                    <Field label="Ends" required>
                        <TextInput
                            type="datetime-local"
                            value={endsAt}
                            onChange={(event) => {
                                setEndsAt(event.target.value)
                            }}
                        />
                    </Field>
                </div>
            ) : (
                <div className="space-y-4">
                    <Field
                        label="Days"
                        hint="The day the range STARTS. Empty means every day; an overnight range on Monday also covers Tuesday morning."
                    >
                        <div className="grid gap-2 sm:grid-cols-4">
                            {WEEKDAYS.map((day) => (
                                <Checkbox
                                    key={day.value}
                                    checked={days.includes(day.value)}
                                    onCheckedChange={(checked) => {
                                        setDays((current) =>
                                            checked
                                                ? [...current, day.value]
                                                : current.filter(
                                                      (entry) =>
                                                          entry !== day.value
                                                  )
                                        )
                                    }}
                                    label={day.label}
                                />
                            ))}
                        </div>
                    </Field>
                    <div className="grid gap-4 sm:grid-cols-3">
                        <Field label="From" hint="Local HH:mm, inclusive.">
                            <TextInput
                                type="time"
                                value={from}
                                onChange={(event) => {
                                    setFrom(event.target.value)
                                }}
                            />
                        </Field>
                        <Field label="To" hint="Local HH:mm, exclusive.">
                            <TextInput
                                type="time"
                                value={to}
                                onChange={(event) => {
                                    setTo(event.target.value)
                                }}
                            />
                        </Field>
                        <Field
                            label="Timezone"
                            hint="IANA zone, e.g. Europe/Paris."
                        >
                            <TextInput
                                value={timezone}
                                onChange={(event) => {
                                    setTimezone(event.target.value)
                                }}
                                autoComplete="off"
                            />
                        </Field>
                    </div>
                </div>
            )}

            <div className="grid gap-4 sm:grid-cols-2">
                <Field
                    label="Alerts"
                    hint="When on, matching events are recorded as suppressed and no channel or personal digest is sent."
                >
                    <Switch
                        checked={suppressNotifications}
                        onCheckedChange={setSuppressNotifications}
                        label="Silence notifications"
                    />
                </Field>
                <Field
                    label="Releases"
                    hint="Block refusal wins over a queue when two active windows disagree."
                >
                    <Select
                        value={deploymentAction}
                        onValueChange={(value) => {
                            setDeploymentAction(
                                value as 'allow' | 'block' | 'queue'
                            )
                        }}
                        options={[...ACTIONS]}
                    />
                </Field>
                <Field label="Enabled">
                    <Switch
                        checked={enabled}
                        onCheckedChange={setEnabled}
                        label="Enabled"
                    />
                </Field>
                <Field label="Reason" optional>
                    <TextInput
                        value={reason}
                        onChange={(event) => {
                            setReason(event.target.value)
                        }}
                        placeholder="Why this window exists"
                        autoComplete="off"
                    />
                </Field>
            </div>
        </FormSheet>
    )
}
