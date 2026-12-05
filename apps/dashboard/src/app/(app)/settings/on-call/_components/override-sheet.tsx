'use client'

import { useState } from 'react'

import { useCreateOverride } from '@/domains/on-call/hooks'
import { fromDateTimeLocal, toDateTimeLocal } from '@/domains/on-call/model'

import type { OnCallSchedule, OnCallUser } from '@deployer/bff-contracts'
import {
    Field,
    FormSheet,
    errorMessage,
    Select,
    Textarea,
    TextInput,
} from '@deployer/ui/dashboard'

/**
 * A one-off swap on an existing schedule.
 *
 * Overrides are half-open, absolute intervals. The browser-local input is
 * converted to an ISO instant before it reaches the API; the schedule's zone is
 * only the rotation's zone, never the override's.
 */
export function OverrideSheet({
    schedules,
    directory,
    onClose,
}: {
    schedules: readonly OnCallSchedule[]
    directory: readonly OnCallUser[]
    onClose: () => void
}) {
    const enabled = schedules.filter((schedule) => schedule.enabled)
    const [scheduleId, setScheduleId] = useState(enabled[0]?.id ?? '')
    const [userId, setUserId] = useState('')
    const [startsAt, setStartsAt] = useState(
        toDateTimeLocal(new Date().toISOString())
    )
    const [endsAt, setEndsAt] = useState(
        toDateTimeLocal(
            new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString()
        )
    )
    const [reason, setReason] = useState('')
    const create = useCreateOverride(onClose)

    const submit = (event: React.FormEvent<HTMLFormElement>) => {
        event.preventDefault()
        const start = fromDateTimeLocal(startsAt)
        const end = fromDateTimeLocal(endsAt)
        if (start === null || end === null) return
        create.mutate({
            scheduleId,
            userId,
            startsAt: start,
            endsAt: end,
            ...(reason.trim() === '' ? {} : { reason: reason.trim() }),
        })
    }

    return (
        <FormSheet
            open
            onOpenChange={(open) => {
                if (!open) onClose()
            }}
            title="Add an override"
            description="One person covers the schedule for this interval, regardless of the rotation. The interval is half-open: it ends at the end time."
            submitLabel="Add override"
            pending={create.isPending}
            error={
                create.error === null ? undefined : errorMessage(create.error)
            }
            onSubmit={submit}
            submitDisabled={
                scheduleId === '' ||
                userId === '' ||
                startsAt === '' ||
                endsAt === ''
            }
        >
            <Field label="Schedule" required>
                <Select
                    value={scheduleId}
                    onValueChange={setScheduleId}
                    placeholder="Choose a schedule"
                    options={enabled.map((schedule) => ({
                        value: schedule.id,
                        label: schedule.name,
                        description: schedule.timezone,
                    }))}
                />
            </Field>
            <Field label="Who covers it" required>
                <Select
                    value={userId}
                    onValueChange={setUserId}
                    placeholder="Choose a person"
                    options={directory.map((user) => ({
                        value: user.id,
                        label: user.name,
                        description: user.email,
                    }))}
                />
            </Field>
            <div className="grid gap-4 sm:grid-cols-2">
                <Field
                    label="Starts"
                    hint="Your browser's local time; stored as an instant."
                    required
                >
                    <TextInput
                        type="datetime-local"
                        value={startsAt}
                        onChange={(event) => setStartsAt(event.target.value)}
                    />
                </Field>
                <Field label="Ends" required>
                    <TextInput
                        type="datetime-local"
                        value={endsAt}
                        onChange={(event) => setEndsAt(event.target.value)}
                    />
                </Field>
            </div>
            <Field
                label="Reason"
                hint="Kept with the override so a handoff is explainable."
            >
                <Textarea
                    rows={3}
                    value={reason}
                    onChange={(event) => setReason(event.target.value)}
                    placeholder="Covering for a holiday"
                />
            </Field>
        </FormSheet>
    )
}
