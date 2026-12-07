'use client'

import { Plus, X } from 'lucide-react'
import { useState } from 'react'

import type {
    OnCallChannel,
    OnCallPolicy,
    OnCallPolicyCreate,
    OnCallSchedule,
    OnCallUser,
} from '@deployer/bff-contracts'
import {
    Button,
    Field,
    FormSheet,
    errorMessage,
    Select,
    Switch,
    TextInput,
    Textarea,
} from '@deployer/ui/dashboard'

import { useCreatePolicy, useUpdatePolicy } from '@/domains/on-call/hooks'

interface DraftStep {
    afterMinutes: string
    channelIds: string[]
    userIds: string[]
}

const stepFromPolicy = (policy: OnCallPolicy | null): DraftStep[] =>
    policy === null
        ? [{ afterMinutes: '0', channelIds: [], userIds: [] }]
        : policy.steps.map((step) => ({
              afterMinutes: String(step.afterMinutes),
              channelIds: [...step.channelIds],
              userIds: [...step.userIds],
          }))

/**
 * Add or edit an escalation policy.
 *
 * A step's delay is measured from the START of the current cycle, not from the
 * previous step. Leaving both targets empty means "page whoever the schedule says
 * is on call"; naming people overrides that for the step.
 */
export function PolicySheet({
    policy,
    schedules,
    directory,
    channels,
    onClose,
}: {
    policy: OnCallPolicy | null
    schedules: readonly OnCallSchedule[]
    directory: readonly OnCallUser[]
    channels: readonly OnCallChannel[]
    onClose: () => void
}) {
    const [name, setName] = useState(policy?.name ?? '')
    const [description, setDescription] = useState(policy?.description ?? '')
    const [enabled, setEnabled] = useState(policy?.enabled ?? true)
    const [isDefault, setIsDefault] = useState(policy?.isDefault ?? true)
    const [scheduleId, setScheduleId] = useState(
        policy?.scheduleId ?? '__none__'
    )
    const [repeatCount, setRepeatCount] = useState(
        String(policy?.repeatCount ?? 0)
    )
    const [repeatAfterMinutes, setRepeatAfterMinutes] = useState(
        String(policy?.repeatAfterMinutes ?? 15)
    )
    const [steps, setSteps] = useState<DraftStep[]>(stepFromPolicy(policy))
    const create = useCreatePolicy(onClose)
    const update = useUpdatePolicy(onClose)
    const pending = create.isPending || update.isPending
    const error = create.error ?? update.error ?? null

    const setStep = (index: number, patch: Partial<DraftStep>) => {
        setSteps((current) =>
            current.map((step, position) =>
                position === index ? { ...step, ...patch } : step
            )
        )
    }

    const submit = (event: React.SyntheticEvent<HTMLFormElement>) => {
        event.preventDefault()
        const body: OnCallPolicyCreate = {
            name: name.trim(),
            ...(description.trim() === ''
                ? {}
                : { description: description.trim() }),
            enabled,
            isDefault,
            scheduleId: scheduleId === '__none__' ? null : scheduleId,
            repeatCount: Number(repeatCount) || 0,
            repeatAfterMinutes: Number(repeatAfterMinutes) || 0,
            steps: steps.map((step) => ({
                afterMinutes: Number(step.afterMinutes) || 0,
                channelIds: step.channelIds,
                userIds: step.userIds,
            })),
        }
        if (policy === null) create.mutate(body)
        else update.mutate({ id: policy.id, body })
    }

    return (
        <FormSheet
            open
            onOpenChange={(open) => {
                if (!open) onClose()
            }}
            title={
                policy === null
                    ? 'Add escalation policy'
                    : `Edit ${policy.name}`
            }
            description="Ordered steps. The worker applies the default policy to a new incident; an acknowledgement or recovery stops it."
            submitLabel={policy === null ? 'Add policy' : 'Save policy'}
            pending={pending}
            error={error === null ? undefined : errorMessage(error)}
            onSubmit={submit}
            size="lg"
        >
            <div className="grid gap-4 sm:grid-cols-2">
                <Field label="Name" required>
                    <TextInput
                        value={name}
                        onChange={(event) => {
                            setName(event.target.value)
                        }}
                        placeholder="Primary escalation"
                        autoComplete="off"
                    />
                </Field>
                <Field
                    label="On-call schedule"
                    hint="Used when a step names no users."
                >
                    <Select
                        value={scheduleId}
                        onValueChange={setScheduleId}
                        placeholder="No schedule"
                        options={[
                            { value: '__none__', label: 'No schedule' },
                            ...schedules.map((schedule) => ({
                                value: schedule.id,
                                label: schedule.name,
                                description: schedule.timezone,
                            })),
                        ]}
                    />
                </Field>
                <Field label="Enabled">
                    <Switch
                        checked={enabled}
                        onCheckedChange={setEnabled}
                        label="Enabled"
                    />
                </Field>
                <Field
                    label="Use for new incidents"
                    hint="At most one policy is the default."
                >
                    <Switch
                        checked={isDefault}
                        onCheckedChange={setIsDefault}
                        label="Default policy"
                    />
                </Field>
                <Field
                    label="Repeats"
                    hint="Extra passes through all steps; 0 means one pass."
                >
                    <TextInput
                        type="number"
                        min={0}
                        max={10}
                        value={repeatCount}
                        onChange={(event) => {
                            setRepeatCount(event.target.value)
                        }}
                    />
                </Field>
                <Field
                    label="Repeat after"
                    hint="Minutes after the last step before the next cycle."
                >
                    <TextInput
                        type="number"
                        min={0}
                        max={1440}
                        value={repeatAfterMinutes}
                        onChange={(event) => {
                            setRepeatAfterMinutes(event.target.value)
                        }}
                    />
                </Field>
            </div>
            <Field
                label="Description"
                hint="Why this policy exists; shown on the policy row."
            >
                <Textarea
                    rows={2}
                    value={description}
                    onChange={(event) => {
                        setDescription(event.target.value)
                    }}
                    placeholder="Page the primary, then the backup after 10 minutes"
                />
            </Field>

            <div className="space-y-3">
                <div className="flex flex-wrap items-end justify-between gap-2">
                    <div>
                        <p className="text-sm font-medium">Steps</p>
                        <p className="text-muted-foreground text-sm">
                            Ordered. Leave both targets empty to page the
                            schedule's current member.
                        </p>
                    </div>
                    <Button
                        type="button"
                        variant="secondary"
                        size="sm"
                        onClick={() => {
                            setSteps((current) => [
                                ...current,
                                {
                                    afterMinutes: '0',
                                    channelIds: [],
                                    userIds: [],
                                },
                            ])
                        }}
                    >
                        <Plus aria-hidden />
                        Add step
                    </Button>
                </div>

                {steps.map((step, index) => {
                    const availableChannels = channels.filter(
                        (channel) => !step.channelIds.includes(channel.id)
                    )
                    const availableUsers = directory.filter(
                        (user) => !step.userIds.includes(user.id)
                    )
                    return (
                        <div
                            key={index}
                            className="border-border space-y-3 rounded-lg border p-3"
                        >
                            <div className="flex flex-wrap items-end gap-2">
                                <div className="w-32">
                                    <Field
                                        label={`Step ${String(index + 1)} delay`}
                                        hint="minutes"
                                        required
                                    >
                                        <TextInput
                                            type="number"
                                            min={0}
                                            value={step.afterMinutes}
                                            onChange={(event) => {
                                                setStep(index, {
                                                    afterMinutes:
                                                        event.target.value,
                                                })
                                            }}
                                        />
                                    </Field>
                                </div>
                                <Button
                                    type="button"
                                    variant="quiet"
                                    size="sm"
                                    className="ml-auto px-2"
                                    aria-label={`Remove step ${String(index + 1)}`}
                                    disabled={steps.length === 1}
                                    onClick={() => {
                                        setSteps((current) =>
                                            current.filter(
                                                (_, position) =>
                                                    position !== index
                                            )
                                        )
                                    }}
                                >
                                    <X aria-hidden />
                                </Button>
                            </div>

                            <div className="grid gap-3 sm:grid-cols-2">
                                <div className="space-y-2">
                                    <p className="text-sm font-medium">
                                        Channels
                                    </p>
                                    <Select
                                        value=""
                                        onValueChange={(channelId) => {
                                            setStep(index, {
                                                channelIds: [
                                                    ...step.channelIds,
                                                    channelId,
                                                ],
                                            })
                                        }}
                                        placeholder="Add a channel"
                                        options={availableChannels.map(
                                            (channel) => ({
                                                value: channel.id,
                                                label: channel.name,
                                                description: channel.kind,
                                            })
                                        )}
                                    />
                                    <div className="flex flex-wrap gap-1">
                                        {step.channelIds.map((channelId) => {
                                            const channel = channels.find(
                                                (entry) =>
                                                    entry.id === channelId
                                            )
                                            return (
                                                <span
                                                    key={channelId}
                                                    className="bg-muted inline-flex items-center gap-1 rounded-md px-2 py-1 text-xs"
                                                >
                                                    {channel?.name ?? channelId}
                                                    <button
                                                        type="button"
                                                        aria-label={`Remove ${channel?.name ?? channelId}`}
                                                        onClick={() => {
                                                            setStep(index, {
                                                                channelIds:
                                                                    step.channelIds.filter(
                                                                        (id) =>
                                                                            id !==
                                                                            channelId
                                                                    ),
                                                            })
                                                        }}
                                                    >
                                                        <X
                                                            aria-hidden
                                                            className="size-3"
                                                        />
                                                    </button>
                                                </span>
                                            )
                                        })}
                                    </div>
                                </div>

                                <div className="space-y-2">
                                    <p className="text-sm font-medium">
                                        People
                                    </p>
                                    <Select
                                        value=""
                                        onValueChange={(userId) => {
                                            setStep(index, {
                                                userIds: [
                                                    ...step.userIds,
                                                    userId,
                                                ],
                                            })
                                        }}
                                        placeholder="Add a person"
                                        options={availableUsers.map((user) => ({
                                            value: user.id,
                                            label: user.name,
                                            description: user.email,
                                        }))}
                                    />
                                    <div className="flex flex-wrap gap-1">
                                        {step.userIds.map((userId) => {
                                            const user = directory.find(
                                                (entry) => entry.id === userId
                                            )
                                            return (
                                                <span
                                                    key={userId}
                                                    className="bg-muted inline-flex items-center gap-1 rounded-md px-2 py-1 text-xs"
                                                >
                                                    {user?.name ?? userId}
                                                    <button
                                                        type="button"
                                                        aria-label={`Remove ${user?.name ?? userId}`}
                                                        onClick={() => {
                                                            setStep(index, {
                                                                userIds:
                                                                    step.userIds.filter(
                                                                        (id) =>
                                                                            id !==
                                                                            userId
                                                                    ),
                                                            })
                                                        }}
                                                    >
                                                        <X
                                                            aria-hidden
                                                            className="size-3"
                                                        />
                                                    </button>
                                                </span>
                                            )
                                        })}
                                    </div>
                                </div>
                            </div>
                        </div>
                    )
                })}
            </div>
        </FormSheet>
    )
}
