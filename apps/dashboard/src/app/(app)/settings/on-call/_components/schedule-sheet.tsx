'use client'

import { ArrowDown, ArrowUp, Plus, X } from 'lucide-react'
import { useState } from 'react'

import type { OnCallSchedule, OnCallUser } from '@deployer/bff-contracts'
import {
    Button,
    Field,
    FormSheet,
    errorMessage,
    Select,
    Switch,
    TextInput,
} from '@deployer/ui/dashboard'

import { useCreateSchedule, useUpdateSchedule } from '@/domains/on-call/hooks'
import { WEEKDAYS } from '@/domains/on-call/model'

/**
 * Add or edit one weekly rotation.
 *
 * The member order IS the rotation order. The form edits that list locally and
 * sends it as `memberIds`; the server replaces the whole list in one transaction,
 * so a half-written rotation is never the answer to "who is on call?".
 */
export function ScheduleSheet({
    schedule,
    directory,
    onClose,
}: {
    /** Null adds a new schedule. */
    schedule: OnCallSchedule | null
    directory: readonly OnCallUser[]
    onClose: () => void
}) {
    const [name, setName] = useState(schedule?.name ?? '')
    const [timezone, setTimezone] = useState(schedule?.timezone ?? 'UTC')
    const [enabled, setEnabled] = useState(schedule?.enabled ?? true)
    const [rotationAnchor, setRotationAnchor] = useState(
        schedule?.rotationAnchor ?? new Date().toISOString().slice(0, 10)
    )
    const [handoffWeekday, setHandoffWeekday] = useState(
        String(schedule?.handoffWeekday ?? 1)
    )
    const [handoffTime, setHandoffTime] = useState(
        schedule?.handoffTime ?? '09:00'
    )
    const [memberIds, setMemberIds] = useState<string[]>(
        schedule?.members.map((member) => member.userId) ?? []
    )
    const [selectedUser, setSelectedUser] = useState('')

    const create = useCreateSchedule(onClose)
    const update = useUpdateSchedule(schedule, onClose)
    const pending = create.isPending || update.isPending
    const error = create.error ?? update.error ?? null

    const addMember = () => {
        if (selectedUser === '' || memberIds.includes(selectedUser)) return
        setMemberIds((current) => [...current, selectedUser])
        setSelectedUser('')
    }

    const move = (index: number, direction: -1 | 1) => {
        setMemberIds((current) => {
            const next = [...current]
            const target = index + direction
            const value = next[index]
            const swap = next[target]
            if (value === undefined || swap === undefined) return current
            next[index] = swap
            next[target] = value
            return next
        })
    }

    const submit = (event: React.SyntheticEvent<HTMLFormElement>) => {
        event.preventDefault()
        const payload = {
            name: name.trim(),
            timezone: timezone.trim(),
            enabled,
            rotationAnchor,
            handoffWeekday: Number(handoffWeekday),
            handoffTime,
            memberIds,
        }
        if (schedule === null) create.mutate(payload)
        else update.mutate(payload)
    }

    return (
        <FormSheet
            open
            onOpenChange={(open) => {
                if (!open) onClose()
            }}
            title={
                schedule === null
                    ? 'Add on-call schedule'
                    : `Edit ${schedule.name}`
            }
            description="A weekly rotation in one timezone. The handoff time is local wall-clock time, including across daylight saving."
            submitLabel={schedule === null ? 'Add schedule' : 'Save schedule'}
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
                        placeholder="Primary on-call"
                        autoComplete="off"
                    />
                </Field>
                <Field
                    label="Timezone"
                    hint="IANA zone, e.g. Europe/Paris or America/New_York."
                    required
                >
                    <TextInput
                        value={timezone}
                        onChange={(event) => {
                            setTimezone(event.target.value)
                        }}
                        placeholder="UTC"
                        autoComplete="off"
                    />
                </Field>
                <Field
                    label="Rotation anchor"
                    hint="The local date the first member's week starts (YYYY-MM-DD)."
                    required
                >
                    <TextInput
                        type="date"
                        value={rotationAnchor}
                        onChange={(event) => {
                            setRotationAnchor(event.target.value)
                        }}
                    />
                </Field>
                <Field label="Handoff weekday" required>
                    <Select
                        value={handoffWeekday}
                        onValueChange={setHandoffWeekday}
                        options={WEEKDAYS.map((day) => ({
                            value: String(day.value),
                            label: day.label,
                        }))}
                    />
                </Field>
                <Field label="Handoff time" hint="Local time, HH:mm." required>
                    <TextInput
                        type="time"
                        value={handoffTime}
                        onChange={(event) => {
                            setHandoffTime(event.target.value)
                        }}
                    />
                </Field>
                <Field
                    label="Enabled"
                    hint="A disabled schedule resolves nobody; its policies still page explicit channels."
                >
                    <Switch
                        checked={enabled}
                        onCheckedChange={setEnabled}
                        label="Enabled"
                    />
                </Field>
            </div>

            <div className="space-y-3">
                <div>
                    <p className="text-sm font-medium">Rotation members</p>
                    <p className="text-muted-foreground text-sm">
                        Ordered. The first member owns the anchor week, then
                        each member owns one week in turn.
                    </p>
                </div>
                <div className="flex flex-wrap items-end gap-2">
                    <div className="min-w-56 flex-1">
                        <Select
                            value={selectedUser}
                            onValueChange={setSelectedUser}
                            placeholder="Choose a person"
                            options={directory
                                .filter((user) => !memberIds.includes(user.id))
                                .map((user) => ({
                                    value: user.id,
                                    label: user.name,
                                    description: user.email,
                                }))}
                        />
                    </div>
                    <Button
                        type="button"
                        variant="secondary"
                        onClick={addMember}
                        disabled={selectedUser === ''}
                    >
                        <Plus aria-hidden />
                        Add member
                    </Button>
                </div>
                {memberIds.length === 0 ? (
                    <p className="text-muted-foreground text-sm">
                        No members yet. An enabled schedule needs at least one.
                    </p>
                ) : (
                    <ol className="border-border divide-border divide-y rounded-lg border">
                        {memberIds.map((userId, index) => {
                            const user = directory.find(
                                (entry) => entry.id === userId
                            )
                            return (
                                <li
                                    key={userId}
                                    className="flex items-center justify-between gap-3 px-3 py-2"
                                >
                                    <span className="min-w-0">
                                        <span className="font-medium">
                                            {index + 1}. {user?.name ?? userId}
                                        </span>
                                        {user ? (
                                            <span className="text-muted-foreground block truncate text-xs">
                                                {user.email}
                                            </span>
                                        ) : null}
                                    </span>
                                    <span className="flex items-center gap-1">
                                        <Button
                                            type="button"
                                            size="sm"
                                            variant="quiet"
                                            className="px-2"
                                            aria-label={`Move ${user?.name ?? userId} earlier`}
                                            disabled={index === 0}
                                            onClick={() => {
                                                move(index, -1)
                                            }}
                                        >
                                            <ArrowUp aria-hidden />
                                        </Button>
                                        <Button
                                            type="button"
                                            size="sm"
                                            variant="quiet"
                                            className="px-2"
                                            aria-label={`Move ${user?.name ?? userId} later`}
                                            disabled={
                                                index === memberIds.length - 1
                                            }
                                            onClick={() => {
                                                move(index, 1)
                                            }}
                                        >
                                            <ArrowDown aria-hidden />
                                        </Button>
                                        <Button
                                            type="button"
                                            size="sm"
                                            variant="quiet"
                                            className="px-2"
                                            aria-label={`Remove ${user?.name ?? userId}`}
                                            onClick={() => {
                                                setMemberIds((current) =>
                                                    current.filter(
                                                        (id) => id !== userId
                                                    )
                                                )
                                            }}
                                        >
                                            <X aria-hidden />
                                        </Button>
                                    </span>
                                </li>
                            )
                        })}
                    </ol>
                )}
            </div>
        </FormSheet>
    )
}
