'use client'

import { Minus, Plus } from 'lucide-react'
import { useRouter } from 'next/navigation'
import { useState } from 'react'

import {
    NumberField,
    QuantityField,
    UnsavedBar,
    useDraft,
} from '@/domains/service-config/fields'
import {
    countRuntimeDraftErrors,
    draftFromOverview,
    draftToSaveBody,
    useRestartService,
    useRuntimeOverview,
    useRuntimePlacement,
    useSaveRuntime,
    useScaleRuntime,
    useSleepPreview,
    useWakePreview,
    validateRuntimeDraft,
    type RuntimeDraft,
} from '@/domains/service-config/runtime-hooks'
import { AppLink } from '@/lib/app-link'

import {
    Button,
    ConfirmDialog,
    DataTable,
    EmptyState,
    errorMessage,
    Field,
    FormSheet,
    IconButton,
    InlineAlert,
    KeyValueList,
    Panel,
    ReadError,
    rules,
    Select,
    SkeletonCard,
    StatusMark,
    TextInput,
    useFormState,
    type DataTableColumn,
} from '@deployer/ui/dashboard'

import type {
    ServiceRuntimeHealthCheck,
    ServiceRuntimeOverview,
    ServiceRuntimePlacement,
    ServiceRuntimePlacementNode,
} from '@deployer/bff-contracts'

const STRATEGY_OPTIONS = [
    {
        value: 'rolling',
        label: 'Rolling (start-first)',
        description: 'Start the new version, verify it, then retire the old one.',
    },
    {
        value: 'recreate',
        label: 'Recreate (stop-first)',
        description: 'Stop the old version first. Downtime, fastest convergence.',
    },
    {
        value: 'blue-green',
        label: 'Blue-green',
        description: 'Run both versions, verify the new one, drain the old one.',
    },
    {
        value: 'canary',
        label: 'Canary',
        description: 'Run both versions for an observation window before retiring the old one.',
    },
]

const STRATEGY_OVERRIDE_OPTIONS = [
    { value: '', label: 'Use service default', description: 'No environment-specific override.' },
    ...STRATEGY_OPTIONS,
]

const RESTART_OPTIONS = [
    {
        value: 'default',
        label: 'Runner default',
        description: 'Keep the restart policy the runner ships with.',
    },
    { value: 'any', label: 'Always', description: 'Restart whenever the instance stops.' },
    {
        value: 'on-failure',
        label: 'On failure',
        description: 'Restart only after a crash, up to a limit.',
    },
    { value: 'none', label: 'Never', description: 'Leave a stopped instance stopped.' },
]

export function RuntimeView({ serviceId }: { serviceId: string }) {
    const overview = useRuntimeOverview(serviceId)
    const placement = useRuntimePlacement(serviceId)

    if (!overview.data || !placement.data) {
        if (overview.isError || placement.isError) {
            return (
                <ReadError
                    what="the runtime settings"
                    onRetry={() => {
                        void overview.refetch()
                        void placement.refetch()
                    }}
                />
            )
        }
        return <SkeletonCard lines={8} />
    }

    return (
        <RuntimeEditor
            serviceId={serviceId}
            saved={overview.data}
            placement={placement.data}
        />
    )
}

function RuntimeEditor({
    serviceId,
    saved,
    placement,
}: {
    serviceId: string
    saved: ServiceRuntimeOverview
    placement: ServiceRuntimePlacement
}) {
    const { value: runtime, update, dirty, discard } = useDraft(draftFromOverview(saved))
    const save = useSaveRuntime(serviceId)
    const scale = useScaleRuntime(serviceId)
    const router = useRouter()
    const restart = useRestartService(serviceId, {
        onStarted: (releaseId) => {
            router.push(`/releases/${releaseId}`)
        },
    })
    const sleepPreview = useSleepPreview(serviceId)
    const wakePreview = useWakePreview(serviceId, {
        onStarted: (releaseId) => {
            router.push(`/releases/${releaseId}`)
        },
    })
    const [portOpen, setPortOpen] = useState(false)
    const [restartOpen, setRestartOpen] = useState(false)

    const set = <K extends keyof RuntimeDraft>(key: K, next: RuntimeDraft[K]) => {
        update((current) => ({ ...current, [key]: next }))
    }

    const errors = validateRuntimeDraft(runtime)
    const errorCount = countRuntimeDraftErrors(errors)
    const base = `/services/${serviceId}`

    return (
        <>
            <PortPanel
                serviceId={serviceId}
                serviceName={saved.service.name}
                port={saved.service.port}
                open={portOpen}
                onOpenChange={setPortOpen}
            />

            <Panel
                title="Scaling"
                description="The desired number of instances of this service."
                padded
            >
                <div className="space-y-5">
                    <Field
                        label="Replicas"
                        hint="Instances of this service. Use 0 to keep it deployed with nothing running."
                        error={errors.replicas}
                    >
                        <div className="flex items-center gap-2">
                            <IconButton
                                aria-label="Remove a replica"
                                disabled={runtime.replicas <= 0}
                                onClick={() => {
                                    set('replicas', Math.max(0, runtime.replicas - 1))
                                }}
                            >
                                <Minus />
                            </IconButton>
                            <NumberField
                                integer
                                className="w-20 text-center"
                                value={runtime.replicas}
                                onValueChange={(next) => {
                                    set('replicas', next)
                                }}
                            />
                            <IconButton
                                aria-label="Add a replica"
                                onClick={() => {
                                    set('replicas', runtime.replicas + 1)
                                }}
                            >
                                <Plus />
                            </IconButton>
                            <Button
                                size="sm"
                                variant="secondary"
                                loading={scale.pending}
                                disabled={save.pending}
                                onClick={() => {
                                    scale.mutate(runtime.replicas)
                                }}
                            >
                                Apply to running service
                            </Button>
                        </div>
                    </Field>
                    <p className="text-muted-foreground text-sm">
                        Autoscaling is not served by the API yet. This count is the fixed
                        desired state the next rollout applies.
                    </p>
                </div>
            </Panel>

            <Panel
                title="Restart"
                description="Deploy the service's last successful release again, without rebuilding it."
                padded
            >
                <div className="flex flex-wrap items-center justify-between gap-3">
                    <p className="text-muted-foreground max-w-prose text-sm">
                        A restart starts a new release from the image the last successful
                        release recorded. Saved runtime and variable changes take effect when
                        that release starts.
                    </p>
                    <Button
                        onClick={() => {
                            setRestartOpen(true)
                        }}
                    >
                        Restart service
                    </Button>
                </div>
                <ConfirmDialog
                    open={restartOpen}
                    onOpenChange={setRestartOpen}
                    title="Restart the service?"
                    consequence="The runtime deploys the last successful release again from its recorded image; nothing is rebuilt. If the service has no successful release, nothing is queued."
                    confirmLabel="Restart service"
                    destructive={false}
                    pending={restart.pending}
                    onConfirm={() => restart.mutateAsync()}
                />
            </Panel>

            <Panel
                title="Resources"
                description="A reservation is what the scheduler sets aside. A limit is the most an instance may use."
                padded
            >
                <div className="grid gap-4 sm:grid-cols-2">
                    <Field
                        label="CPU limit"
                        hint="Cores, like 0.5. Empty means no limit."
                        error={errors.cpu}
                    >
                        <NumberField
                            allowEmpty
                            value={runtime.cpuLimit}
                            onValueChange={(next) => {
                                set('cpuLimit', next)
                            }}
                        />
                    </Field>
                    <Field label="CPU reservation" hint="Cores. Empty reserves nothing.">
                        <NumberField
                            allowEmpty
                            value={runtime.cpuReservation}
                            onValueChange={(next) => {
                                set('cpuReservation', next)
                            }}
                        />
                    </Field>
                    <Field
                        label="Memory limit"
                        hint="An instance over this is restarted. Empty means no limit."
                        error={errors.memory}
                    >
                        <QuantityField
                            allowEmpty
                            unitLabel="Memory limit unit"
                            value={runtime.memoryLimitMiB}
                            onValueChange={(next) => {
                                set('memoryLimitMiB', next)
                            }}
                        />
                    </Field>
                    <Field label="Memory reservation" hint="Empty reserves nothing.">
                        <QuantityField
                            allowEmpty
                            unitLabel="Memory reservation unit"
                            value={runtime.memoryReservationMiB}
                            onValueChange={(next) => {
                                set('memoryReservationMiB', next)
                            }}
                        />
                    </Field>
                </div>
            </Panel>

            <Panel title="Process" padded>
                <div className="space-y-4">
                    <Field
                        label="Start command"
                        hint="Replaces the image's default command. Empty keeps the default."
                        optional
                    >
                        <TextInput
                            mono
                            autoComplete="off"
                            placeholder="node dist/main.js"
                            value={runtime.startCommand}
                            onChange={(event) => {
                                set('startCommand', event.target.value)
                            }}
                        />
                    </Field>
                    <div className="grid gap-4 sm:grid-cols-2">
                        <Field label="Restart policy">
                            <Select
                                value={runtime.restartCondition ?? 'default'}
                                options={RESTART_OPTIONS}
                                onValueChange={(next) => {
                                    set(
                                        'restartCondition',
                                        next === 'default'
                                            ? null
                                            : (next as 'none' | 'on-failure' | 'any')
                                    )
                                }}
                            />
                        </Field>
                        {runtime.restartCondition === 'on-failure' ? (
                            <Field label="Maximum retries" error={errors.maxRetries}>
                                <NumberField
                                    integer
                                    value={runtime.maxAttempts}
                                    onValueChange={(next) => {
                                        set('maxAttempts', next)
                                    }}
                                />
                            </Field>
                        ) : null}
                        <Field
                            label="Graceful shutdown"
                            hint="Seconds an instance gets to finish requests after a stop signal, before it is killed."
                            error={errors.gracefulShutdown}
                        >
                            <NumberField
                                integer
                                value={runtime.gracefulShutdownSeconds}
                                onValueChange={(next) => {
                                    set('gracefulShutdownSeconds', next)
                                }}
                            />
                        </Field>
                    </div>
                </div>
            </Panel>

            <Panel
                title="Preview lifecycle"
                description="Previews can scale to zero when idle and wake on the next visit."
                padded
            >
                <div className="flex flex-wrap items-center gap-3">
                    <Button
                        variant="secondary"
                        loading={sleepPreview.pending}
                        disabled={wakePreview.pending}
                        onClick={() => {
                            sleepPreview.mutate()
                        }}
                    >
                        Sleep now
                    </Button>
                    <Button
                        loading={wakePreview.pending}
                        disabled={sleepPreview.pending}
                        onClick={() => {
                            wakePreview.mutate()
                        }}
                    >
                        Wake now
                    </Button>
                </div>
                <p className="text-muted-foreground mt-3 max-w-prose text-sm">
                    Sleeping stops every container but keeps the image and sealed
                    release. Waking replays them without a build, and the preview
                    route points at a starting page until the new release is ready.
                    Idle previews are slept automatically.
                </p>
            </Panel>

            <HealthCheckPanel health={saved.healthCheck} />
            <RetentionPanel retention={saved.retention} />
            <DeclaredProcessesPanel
                processes={saved.processes}
                portMappings={saved.portMappings}
                primaryPort={saved.service.port}
            />

            <Panel
                title="Update strategy"
                description="How the next release replaces the running version."
                padded
            >
                <div className="grid gap-4 sm:grid-cols-2">
                    <Field
                        label="Sequence"
                        hint="The strategy saved here is the service default; an environment override wins at deploy time."
                    >
                        <Select
                            value={runtime.strategy}
                            options={STRATEGY_OPTIONS}
                            onValueChange={(next) => {
                                set(
                                    'strategy',
                                    next as RuntimeDraft['strategy']
                                )
                            }}
                        />
                    </Field>
                    <Field
                        label="Progress deadline"
                        hint="Seconds the whole replacement may take before the release fails and rolls back."
                        error={errors.progressDeadline}
                    >
                        <NumberField
                            integer
                            value={runtime.progressDeadlineSeconds}
                            onValueChange={(next) => {
                                set('progressDeadlineSeconds', next)
                            }}
                        />
                    </Field>
                    <Field
                        label="Drain window"
                        hint="Seconds both versions stay live after the new one is healthy (blue-green)."
                        error={errors.drain}
                    >
                        <NumberField
                            integer
                            value={runtime.drainSeconds}
                            onValueChange={(next) => {
                                set('drainSeconds', next)
                            }}
                        />
                    </Field>
                    <Field
                        label="Canary observation"
                        hint="Seconds both versions stay live before the old one is retired (canary)."
                        error={errors.canaryPause}
                    >
                        <NumberField
                            integer
                            value={runtime.canaryPauseSeconds}
                            onValueChange={(next) => {
                                set('canaryPauseSeconds', next)
                            }}
                        />
                    </Field>
                    <Field
                        label="Max unavailable"
                        hint="Scheduler-backed runners may stop this many old instances at once."
                        error={errors.surge}
                    >
                        <NumberField
                            integer
                            value={runtime.maxUnavailable}
                            onValueChange={(next) => {
                                set('maxUnavailable', next)
                            }}
                        />
                    </Field>
                    <Field
                        label="Max surge"
                        hint="Scheduler-backed runners may start this many extra instances. 0 with max unavailable > 0 means stop-first."
                        error={errors.surge}
                    >
                        <NumberField
                            integer
                            value={runtime.maxSurge}
                            onValueChange={(next) => {
                                set('maxSurge', next)
                            }}
                        />
                    </Field>
                </div>
                <div className="mt-6 space-y-3">
                    <p className="text-muted-foreground text-sm">
                        Per-environment overrides. The deploy uses the target
                        environment&apos;s mode, falling back to the service default.
                    </p>
                    <div className="grid gap-4 sm:grid-cols-2">
                        {['production', 'staging', 'preview', 'development'].map(
                            (environment) => (
                                <Field
                                    key={environment}
                                    label={
                                        environment.charAt(0).toUpperCase() +
                                        environment.slice(1)
                                    }
                                >
                                    <Select
                                        value={
                                            runtime.environmentStrategies[
                                                environment
                                            ] ?? ''
                                        }
                                        options={STRATEGY_OVERRIDE_OPTIONS}
                                        onValueChange={(next) => {
                                            set('environmentStrategies', {
                                                ...runtime.environmentStrategies,
                                                [environment]: next,
                                            })
                                        }}
                                    />
                                </Field>
                            )
                        )}
                    </div>
                </div>
            </Panel>

            <PlacementPanel placement={placement} replicas={runtime.replicas} />

            <Panel title="Persistent volumes" padded>
                <p className="text-muted-foreground max-w-prose text-sm">
                    No procedure here lists or writes the volumes attached to a service. The
                    fleet lists the volumes that exist on this node, which is a different
                    question, so this tab reports none rather than showing a sample set.
                </p>
            </Panel>

            <Panel title="Pause or delete" padded>
                <div className="flex flex-wrap items-center justify-between gap-3">
                    <p className="text-muted-foreground max-w-prose text-sm">
                        Pausing stops every instance and deleting removes the service. Both live on
                        the service overview.
                    </p>
                    <Button asChild>
                        <AppLink href={base}>Open the service overview</AppLink>
                    </Button>
                </div>
            </Panel>

            <UnsavedBar
                dirty={dirty}
                pending={save.pending}
                saveLabel="Save runtime settings"
                onSave={() => {
                    save.mutate(draftToSaveBody(runtime))
                }}
                onDiscard={discard}
                {...(errorCount > 0
                    ? {
                          blockedReason: `Fix ${String(errorCount)} ${errorCount === 1 ? 'problem' : 'problems'} to save.`,
                      }
                    : {})}
            />
        </>
    )
}

// ── port (real) ──────────────────────────────────────────────────────────────

function PortPanel({
    serviceId,
    serviceName,
    port,
    open,
    onOpenChange,
}: {
    serviceId: string
    serviceName: string
    port: number | null
    open: boolean
    onOpenChange: (open: boolean) => void
}) {
    return (
        <Panel
            title="Network port"
            description="The port the service listens on inside its container."
            actions={
                <Button
                    size="sm"
                    onClick={() => {
                        onOpenChange(true)
                    }}
                >
                    Change port
                </Button>
            }
            padded
        >
            <KeyValueList
                items={[
                    {
                        label: 'Port',
                        value: port === null ? 'None' : String(port),
                        mono: port !== null,
                    },
                ]}
            />
            <PortSheet
                key={String(port)}
                open={open}
                onOpenChange={onOpenChange}
                serviceId={serviceId}
                serviceName={serviceName}
                port={port}
            />
        </Panel>
    )
}

function PortSheet({
    open,
    onOpenChange,
    serviceId,
    serviceName,
    port,
}: {
    open: boolean
    onOpenChange: (open: boolean) => void
    serviceId: string
    serviceName: string
    port: number | null
}) {
    const form = useFormState({
        initial: { port: port === null ? '' : String(port) },
        rules: {
            port: [
                (value: string) =>
                    value.trim() === '' ||
                    (/^\d+$/.test(value.trim()) &&
                        Number(value) >= 1 &&
                        Number(value) <= 65535)
                        ? undefined
                        : 'Enter a port between 1 and 65535',
            ],
        },
    })
    const save = useSaveRuntime(serviceId)
    return (
        <FormSheet
            open={open}
            onOpenChange={(next) => {
                if (!next) form.reset()
                onOpenChange(next)
            }}
            title={`Port of ${serviceName}`}
            submitLabel="Save port"
            pending={save.pending}
            submitDisabled={!form.dirty}
            onSubmit={form.submit((values) => {
                save.mutate(
                    { port: values.port.trim() === '' ? null : Number(values.port) },
                    {
                        onSuccess: () => {
                            onOpenChange(false)
                        },
                    }
                )
            })}
            error={save.error ? errorMessage(save.error) : undefined}
        >
            <Field
                label="Port"
                hint="Empty means the service listens on no port."
                error={form.error('port')}
                optional
            >
                <TextInput {...form.bind('port')} inputMode="numeric" autoComplete="off" />
            </Field>
        </FormSheet>
    )
}

// ── read-only service facts ──────────────────────────────────────────────────

function healthItems(
    health: ServiceRuntimeHealthCheck
): { label: string; value: string; mono?: boolean }[] {
    const items: { label: string; value: string; mono?: boolean }[] = []
    if (health.command !== null) {
        items.push({ label: 'Command', value: health.command, mono: true })
    }
    if (health.path !== null) {
        items.push({ label: 'Path', value: health.path, mono: true })
    }
    if (health.method !== null || health.scheme !== null) {
        items.push({
            label: 'Request',
            value: `${health.method ?? 'GET'} ${health.scheme ?? 'http'}`,
        })
    }
    if (health.host !== null) {
        items.push({ label: 'Host', value: health.host, mono: true })
    }
    if (health.port !== null) {
        items.push({ label: 'Port', value: String(health.port), mono: true })
    }
    if (health.intervalSeconds !== null) {
        items.push({ label: 'Interval', value: `${String(health.intervalSeconds)} s` })
    }
    if (health.timeoutSeconds !== null) {
        items.push({ label: 'Timeout', value: `${String(health.timeoutSeconds)} s` })
    }
    if (health.retries !== null) {
        items.push({ label: 'Retries', value: String(health.retries) })
    }
    if (health.startPeriodSeconds !== null) {
        items.push({
            label: 'Start period',
            value: `${String(health.startPeriodSeconds)} s`,
        })
    }
    if (health.expectedStatus !== null) {
        items.push({ label: 'Expected status', value: String(health.expectedStatus) })
    }
    if (health.expectedText !== null) {
        items.push({ label: 'Expected text', value: health.expectedText, mono: true })
    }
    return items
}

function HealthCheckPanel({ health }: { health: ServiceRuntimeHealthCheck }) {
    const items = healthItems(health)
    return (
        <Panel
            title="Health check"
            description="How a new instance proves it is ready before traffic reaches it."
            padded
        >
            {items.length === 0 ? (
                <EmptyState
                    title="No health check configured"
                    hint="The runtime does not probe this service; a rollout waits for the container to start."
                />
            ) : (
                <KeyValueList items={items} />
            )}
        </Panel>
    )
}

function RetentionPanel({
    retention,
}: {
    retention: ServiceRuntimeOverview['retention']
}) {
    if (retention === null) {
        return (
            <Panel title="Deployment retention" padded>
                <p className="text-muted-foreground max-w-prose text-sm">
                    No retention policy is stored for this service. The runtime keeps its own
                    default number of deployments and images.
                </p>
            </Panel>
        )
    }
    const items: { label: string; value: string; mono?: boolean }[] = []
    if (retention.maxSuccessfulDeployments !== null) {
        items.push({
            label: 'Successful deployments kept',
            value: String(retention.maxSuccessfulDeployments),
        })
    }
    if (retention.maxImages !== null) {
        items.push({ label: 'Images kept for rollback', value: String(retention.maxImages) })
    }
    if (retention.keepArtifacts !== null) {
        items.push({ label: 'Keep build artifacts', value: retention.keepArtifacts ? 'Yes' : 'No' })
    }
    if (retention.autoCleanup !== null) {
        items.push({ label: 'Automatic cleanup', value: retention.autoCleanup ? 'On' : 'Off' })
    }
    if (retention.cleanupSchedule !== null) {
        items.push({ label: 'Cleanup schedule', value: retention.cleanupSchedule, mono: true })
    }
    return (
        <Panel
            title="Deployment retention"
            description="What the runtime keeps after a successful release."
            padded
        >
            {items.length === 0 ? (
                <EmptyState
                    title="Retention is stored empty"
                    hint="The policy exists but records no limits, so the runtime default applies."
                />
            ) : (
                <KeyValueList items={items} />
            )}
        </Panel>
    )
}

interface DeclaredRow {
    id: string
    name: string
    role: string
    replicas: number | null
    command: string
}

function DeclaredProcessesPanel({
    processes,
    portMappings,
    primaryPort,
}: {
    processes: ServiceRuntimeOverview['processes']
    portMappings: ServiceRuntimeOverview['portMappings']
    primaryPort: number | null
}) {
    const rows: DeclaredRow[] = processes.map((process) => ({
        id: `process:${process.name}`,
        name: process.name,
        role: process.role,
        replicas: process.replicas,
        command: process.command ?? 'Image default',
    }))
    const processColumns: DataTableColumn<DeclaredRow>[] = [
        {
            id: 'name',
            header: 'Process',
            primary: true,
            cell: (row) => <span className="font-mono text-sm">{row.name}</span>,
        },
        { id: 'role', header: 'Role', cell: (row) => row.role },
        {
            id: 'replicas',
            header: 'Replicas',
            align: 'end',
            cell: (row) => (row.replicas === null ? '—' : String(row.replicas)),
        },
        {
            id: 'command',
            header: 'Command',
            hideBelow: 'sm',
            cell: (row) => <span className="font-mono text-xs">{row.command}</span>,
        },
    ]

    const ports = [...portMappings]
    if (primaryPort !== null && !ports.some((mapping) => mapping.containerPort === primaryPort)) {
        ports.unshift({
            name: null,
            containerPort: primaryPort,
            hostPort: null,
            protocol: 'tcp',
        })
    }
    const portColumns: DataTableColumn<(typeof ports)[number]>[] = [
        {
            id: 'container',
            header: 'Container port',
            primary: true,
            cell: (mapping) => (
                <span className="font-mono text-sm">
                    {mapping.containerPort}/{mapping.protocol}
                </span>
            ),
        },
        {
            id: 'host',
            header: 'Host port',
            align: 'end',
            cell: (mapping) => (mapping.hostPort === null ? '—' : String(mapping.hostPort)),
        },
        {
            id: 'name',
            header: 'Name',
            hideBelow: 'sm',
            cell: (mapping) => mapping.name ?? '—',
        },
    ]

    return (
        <Panel
            title="Processes and ports"
            description="What the service declares it runs and publishes."
            meta={`${String(rows.length)} ${rows.length === 1 ? 'process' : 'processes'}`}
        >
            <div className="divide-border divide-y">
                <DataTable
                    caption="Declared processes"
                    rows={rows}
                    getRowId={(row) => row.id}
                    columns={processColumns}
                    maxHeight="none"
                    empty={
                        <EmptyState
                            title="No separate processes declared"
                            hint="The service runs one implicit process from its image command."
                        />
                    }
                />
                <DataTable
                    caption="Declared ports"
                    rows={ports}
                    getRowId={(mapping) => `${mapping.protocol}:${String(mapping.containerPort)}`}
                    columns={portColumns}
                    maxHeight="none"
                    empty={<EmptyState title="No ports declared" />}
                />
            </div>
        </Panel>
    )
}

interface PlacementRow {
    node: ServiceRuntimePlacementNode
    matches: boolean | null
}

function PlacementPanel({
    placement,
    replicas,
}: {
    placement: ServiceRuntimePlacement
    replicas: number
}) {
    const rows: PlacementRow[] = placement.nodes.map((node) => ({
        node,
        matches: node.eligible,
    }))
    const schedulable = placement.nodes.filter((node) => node.schedulable).length
    const columns: DataTableColumn<PlacementRow>[] = [
        {
            id: 'node',
            header: 'Node',
            primary: true,
            cell: (row) => <span className="font-mono text-sm">{row.node.name}</span>,
        },
        {
            id: 'role',
            header: 'Role',
            cell: (row) => row.node.role,
        },
        {
            id: 'labels',
            header: 'Labels',
            hideBelow: 'sm',
            cell: (row) => (
                <span className="font-mono text-xs">
                    {Object.entries(row.node.labels)
                        .map(([key, value]) => `${key}=${value}`)
                        .join('  ')}
                </span>
            ),
        },
        {
            id: 'placement',
            header: 'Placement',
            cell: (row) =>
                row.matches === null ? (
                    <StatusMark tone="idle" word="Not reported" />
                ) : row.matches ? (
                    <StatusMark tone="live" word="Eligible" />
                ) : (
                    <StatusMark tone="idle" word="Excluded" />
                ),
        },
    ]

    return (
        <Panel
            title="Placement"
            description="The fleet nodes the scheduler may put this service's tasks on."
            meta={`${String(schedulable)} of ${String(placement.nodes.length)} nodes schedulable`}
        >
            <div className="space-y-4 p-4">
                <p className="text-muted-foreground text-sm">
                    The project service does not store placement constraints yet, so no node is
                    filtered and eligibility is not reported. The list is the fleet&apos;s own
                    node inventory.
                </p>
                {placement.notChecked.includes('nodes') ? (
                    <InlineAlert tone="danger" title="The node inventory could not be read">
                        Try again; the fleet did not answer this read.
                    </InlineAlert>
                ) : null}
                {placement.denied.includes('nodes') ? (
                    <InlineAlert tone="danger" title="This account may not read the fleet">
                        Ask an administrator for node read access.
                    </InlineAlert>
                ) : null}
                {replicas === 0 ? (
                    <p className="text-muted-foreground text-sm">
                        No replicas are requested, so nothing is placed even where nodes are
                        schedulable.
                    </p>
                ) : null}
            </div>
            <DataTable
                caption="Nodes and whether they can run this service"
                rows={rows}
                getRowId={(row) => row.node.id}
                columns={columns}
                maxHeight="none"
                empty={
                    <EmptyState
                        title="No nodes registered"
                        hint="Add a node under Fleet to place services on it."
                    />
                }
            />
        </Panel>
    )
}
