'use client'

import { useEffect, useState } from 'react'

import type {
    ServiceScheduleListRow,
    ServiceScheduleRun,
} from '@deployer/bff-contracts'
import {
    Badge,
    Button,
    ConfirmDialog,
    DataTable,
    EmptyState,
    errorMessage,
    Field,
    InlineAlert,
    Panel,
    ReadError,
    Select,
    Stack,
    StatusMark,
    Switch,
    Textarea,
    TextInput,
    Time,
    type DataTableColumn,
} from '@deployer/ui/dashboard'

import { ScheduleRunsPanel } from '@/domains/schedules/components/schedule-runs-panel'
import {
    useCreateServiceSchedule,
    useDeleteServiceSchedule,
    usePauseServiceSchedule,
    useResumeServiceSchedule,
    useRunServiceScheduleNow,
    useServiceScheduleRuns,
    useServiceSchedules,
    useUpdateServiceSchedule,
    useValidateSchedule,
} from '@/domains/schedules/hooks'
import {
    emptyScheduleForm,
    emptyStep,
    emptyValidationPreview,
    expressionHint,
    formIsValid,
    formToCreateInput,
    formToUpdateInput,
    scheduleToForm,
    validateInputOf,
    validationErrorPreviewOf,
    validationPreviewOf,
    type ScheduleForm,
    type ScheduleMode,
    type ScheduleStepForm,
    type ScheduleValidationPreview,
} from '@/domains/schedules/schedule-form'
import type { ServiceSchedulePlacementProvider } from '@deployer/bff-contracts'

import { useServiceRoute } from '../_components/params'
import { ServiceFrame } from '../_components/service-frame'

const KIND_OPTIONS = [
    { value: 'cron', label: 'Cron' },
    { value: 'interval', label: 'Interval' },
]

const OVERLAP_OPTIONS = [
    { value: 'skip', label: 'Skip while one is running' },
    { value: 'allow', label: 'Allow a second run' },
    { value: 'replace', label: 'Replace the running one' },
]

const MODE_OPTIONS = [
    { value: 'command', label: 'One command' },
    { value: 'steps', label: 'Ordered steps' },
]

const MISSED_RUN_OPTIONS = [
    { value: 'run_once', label: 'Run the latest missed occurrence once' },
    { value: 'skip', label: 'Skip missed occurrences' },
]

const PLACEMENT_OPTIONS = [
    { value: 'docker', label: 'Docker / Swarm' },
    { value: 'kubernetes', label: 'Kubernetes Job' },
    { value: 'nomad', label: 'Nomad batch job' },
]

function stepCount(schedule: ServiceScheduleListRow): number {
    return schedule.steps === null || schedule.steps.length === 0
        ? 1
        : schedule.steps.length
}

function runTone(
    status: ServiceScheduleRun['status']
): 'live' | 'fault' | 'motion' | 'idle' {
    switch (status) {
        case 'success':
            return 'live'
        case 'failed':
            return 'fault'
        case 'running':
        case 'queued':
            return 'motion'
        default:
            return 'idle'
    }
}

function overlapLabel(overlap: ServiceScheduleListRow['overlap']): string {
    return (
        OVERLAP_OPTIONS.find((option) => option.value === overlap)?.label ??
        overlap
    )
}

/** Scheduled jobs of one service: the list, the editor and the run history. */
export default function ServiceSchedulesPage() {
    const { serviceId } = useServiceRoute()
    return (
        <ServiceFrame>
            {() => <SchedulesView serviceId={serviceId} />}
        </ServiceFrame>
    )
}

function SchedulesView({ serviceId }: { serviceId: string }) {
    const schedules = useServiceSchedules(serviceId)
    const [selectedId, setSelectedId] = useState<string | null>(null)
    const [creating, setCreating] = useState(false)

    const selected = schedules.data?.items.find(
        (schedule) => schedule.id === selectedId
    )
    const editorKey = creating ? 'new' : (selected?.id ?? 'none')

    const refused = (schedules.data?.items ?? []).filter(
        (schedule) => schedule.refusal !== null
    )

    return (
        <div className="space-y-4">
            {refused.length === 0 ? null : (
                <InlineAlert tone="warn" title="This node cannot run schedules">
                    {refused[0]?.refusal}
                </InlineAlert>
            )}

            <Panel
                title="Schedules"
                meta={schedules.data?.items.length}
                description="One-shot containers the runtime starts on a cron expression or an interval."
                actions={
                    <Button
                        variant="primary"
                        onClick={() => {
                            setCreating(true)
                            setSelectedId(null)
                        }}
                    >
                        New schedule
                    </Button>
                }
                padded
            >
                {schedules.isError ? (
                    <ReadError
                        what="this service’s schedules"
                        onRetry={() => void schedules.refetch()}
                    />
                ) : schedules.isLoading ? (
                    <p className="text-muted-foreground text-sm">Loading…</p>
                ) : (schedules.data?.items.length ?? 0) === 0 && !creating ? (
                    <EmptyState
                        title="No schedules yet"
                        hint="A schedule runs a command or an ordered list of steps inside the service’s image."
                        action={
                            <Button
                                onClick={() => {
                                    setCreating(true)
                                }}
                            >
                                New schedule
                            </Button>
                        }
                    />
                ) : (
                    <Stack gap={2}>
                        {(schedules.data?.items ?? []).map((schedule) => (
                            <button
                                key={schedule.id}
                                type="button"
                                onClick={() => {
                                    setCreating(false)
                                    setSelectedId(schedule.id)
                                }}
                                className={`border-border flex w-full items-start justify-between gap-3 rounded-md border px-3 py-2 text-left ${
                                    schedule.id === selectedId
                                        ? 'bg-muted'
                                        : 'hover:bg-muted/50'
                                }`}
                            >
                                <span className="min-w-0">
                                    <span className="font-medium">
                                        {schedule.name}
                                    </span>
                                    <span className="text-muted-foreground ml-2 text-sm">
                                        {schedule.kind === 'cron'
                                            ? 'cron'
                                            : 'interval'}
                                    </span>
                                    <span className="text-muted-foreground block text-xs">
                                        {schedule.expression} ·{' '}
                                        {schedule.timezone}
                                    </span>
                                    {schedule.refusal === null ? null : (
                                        <span className="text-destructive block text-xs">
                                            {schedule.refusal}
                                        </span>
                                    )}
                                </span>
                                <span className="flex shrink-0 flex-wrap items-center gap-2">
                                    <Badge>
                                        {overlapLabel(schedule.overlap)}
                                    </Badge>
                                    <Badge>
                                        {stepCount(schedule)} step
                                        {stepCount(schedule) === 1 ? '' : 's'}
                                    </Badge>
                                    {schedule.enabled ? null : (
                                        <Badge>Off</Badge>
                                    )}
                                    {schedule.paused ? (
                                        <Badge>Paused</Badge>
                                    ) : null}
                                    {schedule.enabled &&
                                    schedule.nextRunAt !== null ? (
                                        <span className="text-muted-foreground flex items-center gap-1 text-xs">
                                            Next{' '}
                                            <Time value={schedule.nextRunAt} />
                                        </span>
                                    ) : (
                                        <span className="text-muted-foreground text-xs">
                                            No next run
                                        </span>
                                    )}
                                    {schedule.lastRun === null ? (
                                        <span className="text-muted-foreground text-xs">
                                            Never run
                                        </span>
                                    ) : (
                                        <span className="flex items-center gap-1.5 text-xs">
                                            <StatusMark
                                                tone={runTone(
                                                    schedule.lastRun.status
                                                )}
                                                word={schedule.lastRun.status}
                                            />
                                            <Time
                                                value={
                                                    schedule.lastRun
                                                        .startedAt ??
                                                    schedule.lastRun.createdAt
                                                }
                                                className="text-muted-foreground"
                                            />
                                        </span>
                                    )}
                                </span>
                            </button>
                        ))}
                    </Stack>
                )}
            </Panel>

            {creating || selected !== undefined ? (
                <ScheduleEditor
                    key={editorKey}
                    serviceId={serviceId}
                    schedule={selected}
                    onDone={() => {
                        setCreating(false)
                        setSelectedId(null)
                    }}
                    onCancel={() => {
                        setCreating(false)
                        setSelectedId(null)
                    }}
                />
            ) : null}

            {selected === undefined ? null : (
                <RunsPanel serviceId={serviceId} schedule={selected} />
            )}

            {selected === undefined ? null : (
                <ScheduleRunsPanel serviceId={serviceId} schedule={selected} />
            )}
        </div>
    )
}

function ScheduleEditor({
    serviceId,
    schedule,
    onDone,
    onCancel,
}: {
    serviceId: string
    schedule: ServiceScheduleListRow | undefined
    onDone: () => void
    onCancel: () => void
}) {
    const initial =
        schedule === undefined ? emptyScheduleForm() : scheduleToForm(schedule)
    const [name, setName] = useState(initial.name)
    const [kind, setKind] = useState(initial.kind)
    const [expression, setExpression] = useState(initial.expression)
    const [timezone, setTimezone] = useState(initial.timezone)
    const [overlap, setOverlap] = useState(initial.overlap)
    const [missedRunPolicy, setMissedRunPolicy] = useState(
        initial.missedRunPolicy
    )
    const [mode, setMode] = useState<ScheduleMode>(initial.mode)
    const [command, setCommand] = useState(initial.command)
    const [steps, setSteps] = useState<ScheduleStepForm[]>(initial.steps)
    const [retries, setRetries] = useState(initial.retries)
    const [retryBackoffSeconds, setRetryBackoffSeconds] = useState(
        initial.retryBackoffSeconds
    )
    const [timeoutSeconds, setTimeoutSeconds] = useState(initial.timeoutSeconds)
    const [ttlSeconds, setTtlSeconds] = useState(initial.ttlSeconds)
    const [enabled, setEnabled] = useState(initial.enabled)
    const [placementProvider, setPlacementProvider] =
        useState<ServiceSchedulePlacementProvider>(initial.placementProvider)
    const [placementClusterId, setPlacementClusterId] = useState(
        initial.placementClusterId
    )
    const [placementNamespace, setPlacementNamespace] = useState(
        initial.placementNamespace
    )
    const [placementDatacenter, setPlacementDatacenter] = useState(
        initial.placementDatacenter
    )
    const [placementJobName, setPlacementJobName] = useState(
        initial.placementJobName
    )
    const [confirmingDelete, setConfirmingDelete] = useState(false)
    const [validation, setValidation] = useState<ScheduleValidationPreview>(
        emptyValidationPreview()
    )

    const create = useCreateServiceSchedule(serviceId, { onDone })
    const update = useUpdateServiceSchedule(serviceId, { onDone })
    const remove = useDeleteServiceSchedule(serviceId, { onDone })
    const validate = useValidateSchedule(serviceId)

    const form: ScheduleForm = {
        name,
        kind,
        expression,
        timezone,
        overlap,
        missedRunPolicy,
        mode,
        command,
        steps,
        retries,
        retryBackoffSeconds,
        timeoutSeconds,
        ttlSeconds,
        enabled,
        placementProvider,
        placementClusterId,
        placementNamespace,
        placementDatacenter,
        placementJobName,
    }

    const requestValidation = () => {
        const payload = validateInputOf({ kind, expression, timezone })
        if (payload.expression === '') {
            setValidation(emptyValidationPreview())
            return
        }
        validate.mutate(payload, {
            onSuccess: (result) => {
                setValidation(validationPreviewOf(result))
            },
            onError: (error) => {
                setValidation(validationErrorPreviewOf(error))
            },
        })
    }

    useEffect(() => {
        if (expression.trim() === '') {
            setValidation(emptyValidationPreview())
            return
        }
        const handle = setTimeout(() => {
            validate.mutate(validateInputOf({ kind, expression, timezone }), {
                onSuccess: (result) => {
                    setValidation(validationPreviewOf(result))
                },
                onError: (error) => {
                    setValidation(validationErrorPreviewOf(error))
                },
            })
        }, 350)
        return () => {
            clearTimeout(handle)
        }
        // The mutation object is recreated per render; the fields below are the
        // only inputs that should trigger a fresh server validation.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [kind, expression, timezone])

    const valid = formIsValid(form)
    const pending = create.pending || update.pending
    const failure = create.error ?? update.error ?? remove.error

    const save = () => {
        if (schedule === undefined) {
            create.mutate(formToCreateInput(form))
            return
        }
        update.mutate({
            scheduleId: schedule.id,
            body: formToUpdateInput(form, schedule.rowVersion),
        })
    }

    return (
        <Panel
            title={schedule === undefined ? 'New schedule' : schedule.name}
            meta={
                schedule === undefined
                    ? undefined
                    : `v${String(schedule.rowVersion)}`
            }
            actions={
                <div className="flex items-center gap-2">
                    <Button variant="quiet" onClick={onCancel}>
                        Cancel
                    </Button>
                    <Button loading={pending} disabled={!valid} onClick={save}>
                        {schedule === undefined ? 'Create' : 'Save'}
                    </Button>
                </div>
            }
            padded
        >
            <Stack gap={4}>
                <div className="grid gap-4 sm:grid-cols-3">
                    <Field
                        label="Name"
                        hint="Lowercase letters, digits, - and _."
                        required
                    >
                        <TextInput
                            value={name}
                            onChange={(event) => {
                                setName(event.target.value)
                            }}
                            placeholder="nightly-backup"
                            mono
                        />
                    </Field>
                    <Field label="Kind" required>
                        <Select
                            value={kind}
                            onValueChange={(next) => {
                                setKind(next as ScheduleForm['kind'])
                            }}
                            options={KIND_OPTIONS}
                        />
                    </Field>
                    <Field
                        label={kind === 'cron' ? 'Cron expression' : 'Interval'}
                        hint={expressionHint(kind)}
                        required
                    >
                        <TextInput
                            value={expression}
                            onChange={(event) => {
                                setExpression(event.target.value)
                            }}
                            onBlur={() => {
                                requestValidation()
                            }}
                            placeholder={kind === 'cron' ? '0 3 * * *' : '15m'}
                            mono
                        />
                    </Field>
                    <Field
                        label="Timezone"
                        hint="An IANA name, like UTC."
                        required
                    >
                        <TextInput
                            value={timezone}
                            onChange={(event) => {
                                setTimezone(event.target.value)
                            }}
                            onBlur={() => {
                                requestValidation()
                            }}
                            placeholder="UTC"
                            mono
                        />
                    </Field>
                    <Field label="Overlap">
                        <Select
                            value={overlap}
                            onValueChange={(next) => {
                                setOverlap(next as ScheduleForm['overlap'])
                            }}
                            options={OVERLAP_OPTIONS}
                        />
                    </Field>
                    <Field label="Work" group>
                        <Select
                            value={mode}
                            onValueChange={(next) => {
                                setMode(next as ScheduleMode)
                            }}
                            options={MODE_OPTIONS}
                        />
                    </Field>
                    <Field
                        label="Placement"
                        hint="Docker/Swarm runs locally or as a Swarm service; Kubernetes and Nomad build one-shot batch jobs."
                    >
                        <Select
                            value={placementProvider}
                            onValueChange={(next) => {
                                setPlacementProvider(
                                    next as ServiceSchedulePlacementProvider
                                )
                            }}
                            options={PLACEMENT_OPTIONS}
                        />
                    </Field>
                </div>

                <div className="space-y-2">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                        <div>
                            <p className="text-sm font-medium">
                                Expression check
                            </p>
                            <p className="text-muted-foreground text-sm">
                                Validated by the runtime’s own parser and clock.
                            </p>
                        </div>
                        <Button
                            size="sm"
                            variant="quiet"
                            loading={validate.isPending}
                            disabled={expression.trim() === ''}
                            onClick={requestValidation}
                        >
                            Validate
                        </Button>
                    </div>
                    {validation.status === 'invalid' ? (
                        <InlineAlert
                            tone="danger"
                            title="The runtime refused this expression"
                        >
                            {validation.reason ??
                                'The runtime rejected this schedule expression.'}
                        </InlineAlert>
                    ) : validation.status === 'error' ? (
                        <InlineAlert
                            tone="danger"
                            title="Could not validate the expression"
                        >
                            {validation.error}
                        </InlineAlert>
                    ) : validation.status === 'valid' ? (
                        <InlineAlert
                            tone="info"
                            title="Expression valid — next occurrences"
                        >
                            {validation.nextRuns.length === 0 ? (
                                <p>No upcoming occurrences returned.</p>
                            ) : (
                                <ul className="space-y-1">
                                    {validation.nextRuns.map((next) => (
                                        <li key={next}>
                                            <Time value={next} />
                                        </li>
                                    ))}
                                </ul>
                            )}
                        </InlineAlert>
                    ) : null}
                </div>

                {placementProvider === 'docker' ? null : (
                    <div className="grid gap-4 sm:grid-cols-4">
                        <Field
                            label="Cluster id"
                            hint={
                                placementProvider === 'kubernetes'
                                    ? 'Required for Kubernetes placement.'
                                    : 'Optional Nomad cluster identifier.'
                            }
                            required={placementProvider === 'kubernetes'}
                        >
                            <TextInput
                                value={placementClusterId}
                                onChange={(event) => {
                                    setPlacementClusterId(event.target.value)
                                }}
                                placeholder="cluster-id"
                                mono
                            />
                        </Field>
                        <Field
                            label="Namespace"
                            hint={
                                placementProvider === 'kubernetes'
                                    ? 'Required Kubernetes namespace.'
                                    : 'Optional Nomad namespace.'
                            }
                            required={placementProvider === 'kubernetes'}
                        >
                            <TextInput
                                value={placementNamespace}
                                onChange={(event) => {
                                    setPlacementNamespace(event.target.value)
                                }}
                                placeholder={
                                    placementProvider === 'kubernetes'
                                        ? 'default'
                                        : 'default'
                                }
                                mono
                            />
                        </Field>
                        {placementProvider === 'nomad' ? (
                            <Field
                                label="Datacenter"
                                hint="Required Nomad datacenter."
                                required
                            >
                                <TextInput
                                    value={placementDatacenter}
                                    onChange={(event) => {
                                        setPlacementDatacenter(
                                            event.target.value
                                        )
                                    }}
                                    placeholder="dc1"
                                    mono
                                />
                            </Field>
                        ) : null}
                        <Field label="Job name" hint="Optional override.">
                            <TextInput
                                value={placementJobName}
                                onChange={(event) => {
                                    setPlacementJobName(event.target.value)
                                }}
                                placeholder="nightly-backup"
                                mono
                            />
                        </Field>
                    </div>
                )}

                {mode === 'command' ? (
                    <Field
                        label="Command"
                        hint="Run inside a one-shot container of the service’s image."
                        required
                    >
                        <Textarea
                            value={command}
                            onChange={(event) => {
                                setCommand(event.target.value)
                            }}
                            rows={3}
                            placeholder="node scripts/backup.js"
                            mono
                        />
                    </Field>
                ) : (
                    <StepsEditor steps={steps} onChange={setSteps} />
                )}

                <div className="grid gap-4 sm:grid-cols-3">
                    <Field label="Retries" hint="0–10, applied to each step.">
                        <TextInput
                            type="number"
                            inputMode="numeric"
                            value={retries}
                            onChange={(event) => {
                                setRetries(event.target.value)
                            }}
                        />
                    </Field>
                    <Field label="Timeout (seconds)">
                        <TextInput
                            type="number"
                            inputMode="numeric"
                            value={timeoutSeconds}
                            onChange={(event) => {
                                setTimeoutSeconds(event.target.value)
                            }}
                        />
                    </Field>
                    <Field
                        label="TTL (seconds)"
                        hint="The whole run, all attempts included."
                    >
                        <TextInput
                            type="number"
                            inputMode="numeric"
                            value={ttlSeconds}
                            onChange={(event) => {
                                setTtlSeconds(event.target.value)
                            }}
                        />
                    </Field>
                    <Field
                        label="Retry backoff (seconds)"
                        hint="Doubled per attempt, capped at 300 seconds."
                    >
                        <TextInput
                            type="number"
                            inputMode="numeric"
                            value={retryBackoffSeconds}
                            onChange={(event) => {
                                setRetryBackoffSeconds(event.target.value)
                            }}
                        />
                    </Field>
                    <Field
                        label="Missed runs"
                        hint="When the clock misses an occurrence by more than its grace window."
                    >
                        <Select
                            value={missedRunPolicy}
                            onValueChange={(next) => {
                                setMissedRunPolicy(
                                    next as ScheduleForm['missedRunPolicy']
                                )
                            }}
                            options={MISSED_RUN_OPTIONS}
                        />
                    </Field>
                </div>

                <Field label="Enabled" group>
                    <Switch
                        checked={enabled}
                        onCheckedChange={setEnabled}
                        label="Let the clock run this schedule"
                    />
                </Field>

                {failure ? (
                    <InlineAlert
                        tone="danger"
                        title="Could not save the schedule"
                    >
                        {errorMessage(failure)}
                    </InlineAlert>
                ) : null}

                {schedule === undefined ? null : (
                    <div className="border-border flex justify-end border-t pt-4">
                        <Button
                            variant="danger"
                            loading={remove.pending}
                            onClick={() => {
                                setConfirmingDelete(true)
                            }}
                        >
                            Delete schedule
                        </Button>
                        <ConfirmDialog
                            open={confirmingDelete}
                            onOpenChange={setConfirmingDelete}
                            title={`Delete ${schedule.name}?`}
                            consequence="Its run history is deleted too. This cannot be undone."
                            confirmLabel="Delete schedule"
                            destructive
                            pending={remove.pending}
                            onConfirm={() => remove.mutateAsync(schedule.id)}
                        />
                    </div>
                )}
            </Stack>
        </Panel>
    )
}

function StepsEditor({
    steps,
    onChange,
}: {
    steps: ScheduleStepForm[]
    onChange: (next: ScheduleStepForm[]) => void
}) {
    const update = (index: number, patch: Partial<ScheduleStepForm>) => {
        onChange(
            steps.map((step, at) =>
                at === index ? { ...step, ...patch } : step
            )
        )
    }

    return (
        <div className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                    <p className="text-sm font-medium">Steps</p>
                    <p className="text-muted-foreground text-sm">
                        Run in order; the first failure stops the run.
                    </p>
                </div>
                <Button
                    size="sm"
                    variant="quiet"
                    disabled={steps.length >= 16}
                    onClick={() => {
                        onChange([...steps, emptyStep()])
                    }}
                >
                    Add step
                </Button>
            </div>

            {steps.map((step, index) => (
                <div
                    key={index}
                    className="border-border grid gap-2 rounded-md border px-3 py-2 sm:grid-cols-[1fr_1.4fr_2fr_6rem_auto]"
                >
                    <Field label="Name" required>
                        <TextInput
                            value={step.name}
                            onChange={(event) => {
                                update(index, { name: event.target.value })
                            }}
                            placeholder="backup"
                            mono
                        />
                    </Field>
                    <Field
                        label="Image"
                        hint="Empty uses the service’s image."
                        optional
                    >
                        <TextInput
                            value={step.image}
                            onChange={(event) => {
                                update(index, { image: event.target.value })
                            }}
                            placeholder="postgres:17"
                            mono
                        />
                    </Field>
                    <Field label="Command" required>
                        <TextInput
                            value={step.command}
                            onChange={(event) => {
                                update(index, { command: event.target.value })
                            }}
                            placeholder="pg_dump app"
                            mono
                        />
                    </Field>
                    <Field label="Timeout (s)" optional>
                        <TextInput
                            type="number"
                            inputMode="numeric"
                            value={step.timeoutSeconds}
                            onChange={(event) => {
                                update(index, {
                                    timeoutSeconds: event.target.value,
                                })
                            }}
                        />
                    </Field>
                    <div className="flex items-end">
                        <Button
                            size="sm"
                            variant="quiet"
                            disabled={steps.length <= 1}
                            onClick={() => {
                                onChange(steps.filter((_, at) => at !== index))
                            }}
                        >
                            Remove
                        </Button>
                    </div>
                </div>
            ))}

            {steps.length >= 16 ? (
                <p className="text-muted-foreground text-sm">
                    A schedule has at most 16 steps.
                </p>
            ) : null}
        </div>
    )
}

function RunsPanel({
    serviceId,
    schedule,
}: {
    serviceId: string
    schedule: ServiceScheduleListRow
}) {
    const runs = useServiceScheduleRuns(serviceId, schedule.id)
    const runNow = useRunServiceScheduleNow(serviceId, {
        onDone: () => void runs.refetch(),
    })
    const pause = usePauseServiceSchedule(serviceId, {
        onDone: () => void runs.refetch(),
    })
    const resume = useResumeServiceSchedule(serviceId, {
        onDone: () => void runs.refetch(),
    })
    const [outcome, setOutcome] = useState<ServiceScheduleRun | null>(null)

    const columns: DataTableColumn<ServiceScheduleRun>[] = [
        {
            id: 'status',
            header: 'Status',
            cell: (run) => (
                <StatusMark tone={runTone(run.status)} word={run.status} />
            ),
        },
        {
            id: 'trigger',
            header: 'Trigger',
            cell: (run) => <Badge>{run.trigger}</Badge>,
        },
        {
            id: 'started',
            header: 'Started',
            cell: (run) => <Time value={run.startedAt ?? run.createdAt} />,
        },
        {
            id: 'finished',
            header: 'Finished',
            cell: (run) =>
                run.finishedAt === null ? (
                    <span className="text-muted-foreground">—</span>
                ) : (
                    <Time value={run.finishedAt} />
                ),
        },
        {
            id: 'exit',
            header: 'Exit',
            align: 'end',
            cell: (run) => run.exitCode ?? '—',
        },
        {
            id: 'steps',
            header: 'Steps',
            hideBelow: 'md',
            cell: (run) => {
                if (run.stepResults !== null && run.stepResults.length > 0) {
                    return (
                        <ul className="space-y-0.5 text-xs">
                            {run.stepResults.map((step) => (
                                <li key={step.name}>
                                    <span className="font-medium">
                                        {step.name}
                                    </span>
                                    : {step.status} (exit {step.exitCode ?? '—'}
                                    )
                                </li>
                            ))}
                        </ul>
                    )
                }
                if (run.error !== null) {
                    return (
                        <span className="text-destructive text-xs">
                            {run.error}
                        </span>
                    )
                }
                return <span className="text-muted-foreground">—</span>
            },
        },
    ]

    return (
        <Panel
            title="Runs"
            meta={runs.data?.data.length}
            description="The last 50 runs. A manual run goes through the same executor and overlap policy as a clock tick."
            actions={
                <span className="flex items-center gap-2">
                    {schedule.paused ? (
                        <Button
                            variant="secondary"
                            loading={resume.isPending}
                            onClick={() => {
                                resume.mutate(schedule.id)
                            }}
                        >
                            Resume
                        </Button>
                    ) : (
                        <Button
                            variant="secondary"
                            loading={pause.isPending}
                            onClick={() => {
                                pause.mutate({ scheduleId: schedule.id })
                            }}
                        >
                            Pause
                        </Button>
                    )}
                    <Button
                        loading={runNow.isPending}
                        disabled={schedule.paused}
                        title={
                            schedule.paused
                                ? 'Resume the schedule before running it'
                                : undefined
                        }
                        onClick={() => {
                            runNow.mutate(schedule.id, {
                                onSuccess: (run) => {
                                    setOutcome(run)
                                },
                            })
                        }}
                    >
                        Run now
                    </Button>
                </span>
            }
        >
            <div className="space-y-3 px-4 pt-4 empty:hidden">
                {schedule.refusal === null ? null : (
                    <InlineAlert
                        tone="warn"
                        title="This node cannot run schedules"
                    >
                        {schedule.refusal}
                    </InlineAlert>
                )}
                {outcome !== null &&
                (outcome.status === 'skipped' || outcome.error !== null) ? (
                    <InlineAlert
                        tone="warn"
                        title={
                            outcome.status === 'skipped'
                                ? 'The run was skipped'
                                : 'The run could not start'
                        }
                    >
                        {outcome.error ??
                            'The overlap policy refused a second run while one is running.'}
                    </InlineAlert>
                ) : null}
                {runNow.error ? (
                    <InlineAlert tone="danger" title="Could not start the run">
                        {errorMessage(runNow.error)}
                    </InlineAlert>
                ) : null}
            </div>

            <DataTable
                caption="Schedule runs"
                rows={runs.data?.data ?? []}
                getRowId={(run) => run.id}
                columns={columns}
                loading={runs.isLoading}
                error={
                    runs.isError ? (
                        <ReadError
                            what="this schedule’s runs"
                            onRetry={() => void runs.refetch()}
                        />
                    ) : undefined
                }
                empty={
                    <EmptyState
                        title="No runs yet"
                        hint="Run it now, or wait for the next occurrence."
                    />
                }
            />
        </Panel>
    )
}
