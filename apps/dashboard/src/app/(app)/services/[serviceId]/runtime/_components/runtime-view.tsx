'use client'

import { Minus, Plus, Trash2 } from 'lucide-react'
import { useMemo, useState } from 'react'

import { MetricChart } from '@/components/charts/metric-chart'
import { useUpdateServiceById } from '@/domains/services/hooks'
import {
    NumberField,
    QuantityField,
    UnsavedBar,
    useDraft,
} from '@/domains/service-config/fields'
import {
    useClusterNodes,
    useRuntimeConfig,
    useSaveRuntimeConfig,
    useServiceIdentity,
} from '@/domains/service-config/hooks'
import {
    matchNodes,
    simulateScaling,
    validateRuntime,
    type ClusterNode,
    type Constraint,
    type RestartPolicy,
    type RuntimeConfig,
    type ServiceIdentity,
    type UpdateStrategy,
    type VolumeConfig,
} from '@/domains/service-config/model'
import { AppLink } from '@/lib/app-link'
import { series as demandSeries, timeline } from '@/mocks/random'
import { PreviewBadge } from '@/mocks/preview-note'
import { nextId } from '@/mocks/store'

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
    SegmentedControl,
    Select,
    SkeletonCard,
    StatusMark,
    Switch,
    TextInput,
    useFormState,
    type DataTableColumn,
} from '@deployer/ui/dashboard'

const RESTART_OPTIONS = [
    { value: 'always', label: 'Always', description: 'Restart whenever the instance stops.' },
    { value: 'on-failure', label: 'On failure', description: 'Restart only after a crash, up to a limit.' },
    { value: 'never', label: 'Never', description: 'Leave a stopped instance stopped.' },
]

const OP_OPTIONS = [
    { value: 'equals', label: 'is' },
    { value: 'not-equals', label: 'is not' },
]

const MINUTES = 60
const STEP_MS = 60_000

export function RuntimeView({
    projectId,
    serviceId,
}: {
    projectId: string
    serviceId: string
}) {
    const { query, service, identity } = useServiceIdentity(serviceId)
    if (!service || !identity) {
        return query.isPending ? (
            <SkeletonCard lines={8} />
        ) : (
            <ReadError what="this service" onRetry={() => void query.refetch()} />
        )
    }
    return (
        <RuntimeLoader
            projectId={projectId}
            serviceId={serviceId}
            identity={identity}
            serviceType={service.type}
        />
    )
}

function RuntimeLoader({
    projectId,
    serviceId,
    serviceType,
    identity,
}: {
    projectId: string
    serviceId: string
    serviceType: string
    identity: ServiceIdentity
}) {
    const config = useRuntimeConfig(serviceId, identity)
    const nodes = useClusterNodes()
    if (!config.data || !nodes.data) {
        if (config.isError || nodes.isError) {
            return (
                <ReadError
                    what="the runtime settings"
                    onRetry={() => {
                        void config.refetch()
                        void nodes.refetch()
                    }}
                />
            )
        }
        return <SkeletonCard lines={8} />
    }
    return (
        <RuntimeEditor
            projectId={projectId}
            serviceId={serviceId}
            serviceType={serviceType}
            identity={identity}
            saved={config.data}
            nodes={nodes.data}
        />
    )
}

function RuntimeEditor({
    projectId,
    serviceId,
    serviceType,
    identity,
    saved,
    nodes,
}: {
    projectId: string
    serviceId: string
    serviceType: string
    identity: ServiceIdentity
    saved: RuntimeConfig
    nodes: ClusterNode[]
}) {
    const { value: runtime, update, dirty, discard } = useDraft(saved)
    const save = useSaveRuntimeConfig(serviceId, identity)
    const [addingVolume, setAddingVolume] = useState(false)
    const [removingVolume, setRemovingVolume] = useState<VolumeConfig | null>(null)

    const set = <K extends keyof RuntimeConfig>(key: K, next: RuntimeConfig[K]) => {
        update((current) => ({ ...current, [key]: next }))
    }
    const setAutoscale = (patch: Partial<RuntimeConfig['autoscale']>) => {
        update((current) => ({ ...current, autoscale: { ...current.autoscale, ...patch } }))
    }
    const setUpdate = (patch: Partial<RuntimeConfig['update']>) => {
        update((current) => ({ ...current, update: { ...current.update, ...patch } }))
    }

    const errors = validateRuntime(runtime)
    const errorCount =
        Object.entries(errors).reduce(
            (count, [key, value]) =>
                key === 'constraints' ? count + Object.keys(value as object).length : count + (value ? 1 : 0),
            0
        )

    const matching = useMemo(() => matchNodes(runtime.constraints, nodes), [runtime.constraints, nodes])
    const base = `/services/${serviceId}`

    return (
        <>
            {serviceType === 'worker' ? null : (
                <PortPanel
                    projectId={projectId}
                    serviceId={serviceId}
                    serviceName={identity.name}
                    port={identity.port}
                />
            )}

            <Panel
                title="Scaling"
                description="How many instances run, and whether Deployer adds and removes them for you."
                actions={<PreviewBadge />}
                padded
            >
                <div className="space-y-5">
                    <Switch
                        label="Autoscale"
                        description="Add instances when average CPU is above the target and remove them after the delay."
                        checked={runtime.autoscale.enabled}
                        onCheckedChange={(checked) => {
                            setAutoscale({ enabled: checked })
                        }}
                    />
                    {runtime.autoscale.enabled ? (
                        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
                            <Field label="Minimum replicas" error={errors.autoscaleMin}>
                                <NumberField
                                    integer
                                    value={runtime.autoscale.min}
                                    onValueChange={(next) => {
                                        setAutoscale({ min: next })
                                    }}
                                />
                            </Field>
                            <Field label="Maximum replicas" error={errors.autoscaleMax}>
                                <NumberField
                                    integer
                                    value={runtime.autoscale.max}
                                    onValueChange={(next) => {
                                        setAutoscale({ max: next })
                                    }}
                                />
                            </Field>
                            <Field label="Target CPU" hint="Percent, per replica." error={errors.targetCpu}>
                                <NumberField
                                    integer
                                    value={runtime.autoscale.targetCpu}
                                    onValueChange={(next) => {
                                        setAutoscale({ targetCpu: next })
                                    }}
                                />
                            </Field>
                            <Field label="Scale-down delay" hint="Minutes below target.">
                                <NumberField
                                    integer
                                    value={runtime.autoscale.scaleDownDelayMin}
                                    onValueChange={(next) => {
                                        setAutoscale({ scaleDownDelayMin: next })
                                    }}
                                />
                            </Field>
                        </div>
                    ) : (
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
                            </div>
                        </Field>
                    )}
                    <ScalingPreview serviceId={serviceId} runtime={runtime} />
                </div>
            </Panel>

            <Panel
                title="Resources"
                description="A reservation is what the scheduler sets aside. A limit is the most an instance may use."
                actions={<PreviewBadge />}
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

            <Panel title="Process" actions={<PreviewBadge />} padded>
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
                                value={runtime.restartPolicy}
                                options={RESTART_OPTIONS}
                                onValueChange={(next) => {
                                    set('restartPolicy', next as RestartPolicy)
                                }}
                            />
                        </Field>
                        {runtime.restartPolicy === 'on-failure' ? (
                            <Field label="Maximum retries" error={errors.maxRetries}>
                                <NumberField
                                    integer
                                    value={runtime.maxRetries}
                                    onValueChange={(next) => {
                                        set('maxRetries', next)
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
                title="Update strategy"
                description="How a new version replaces the running one."
                actions={<PreviewBadge />}
                padded
            >
                <div className="space-y-4">
                    <Field label="Strategy" group>
                        <SegmentedControl
                            aria-label="Update strategy"
                            value={runtime.update.strategy}
                            onValueChange={(next) => {
                                setUpdate({ strategy: next as UpdateStrategy })
                            }}
                            options={[
                                { value: 'rolling', label: 'Rolling' },
                                { value: 'recreate', label: 'Recreate' },
                            ]}
                        />
                    </Field>
                    {runtime.update.strategy === 'rolling' ? (
                        <div className="grid gap-4 sm:grid-cols-2">
                            <Field
                                label="Maximum surge"
                                hint="Extra instances allowed during the update."
                                error={errors.update}
                            >
                                <NumberField
                                    integer
                                    value={runtime.update.maxSurge}
                                    onValueChange={(next) => {
                                        setUpdate({ maxSurge: next })
                                    }}
                                />
                            </Field>
                            <Field
                                label="Maximum unavailable"
                                hint="Instances that may be down during the update."
                            >
                                <NumberField
                                    integer
                                    value={runtime.update.maxUnavailable}
                                    onValueChange={(next) => {
                                        setUpdate({ maxUnavailable: next })
                                    }}
                                />
                            </Field>
                        </div>
                    ) : (
                        <p className="text-muted-foreground text-sm">
                            Every old instance stops before the new ones start, so the service is
                            down for a moment on each release.
                        </p>
                    )}
                    <Switch
                        label="Roll back when the health check fails"
                        description="If new instances never become healthy, restore the previous version on its own."
                        checked={runtime.update.rollbackOnFailedHealth}
                        onCheckedChange={(checked) => {
                            setUpdate({ rollbackOnFailedHealth: checked })
                        }}
                    />
                </div>
            </Panel>

            <PlacementPanel
                constraints={runtime.constraints}
                replicas={runtime.replicas}
                nodes={nodes}
                matching={matching}
                errors={errors.constraints}
                onChange={(constraints) => {
                    set('constraints', constraints)
                }}
            />

            <Panel
                title="Persistent volumes"
                description="Storage that survives restarts and new releases."
                meta={String(runtime.volumes.length)}
                actions={
                    <>
                        <PreviewBadge />
                        <Button
                            size="sm"
                            iconStart={<Plus />}
                            onClick={() => {
                                setAddingVolume(true)
                            }}
                        >
                            Add volume
                        </Button>
                    </>
                }
            >
                {errors.volumes ? (
                    <div className="p-4 pb-0">
                        <InlineAlert tone="danger" title="Two volumes share a mount path">
                            {errors.volumes}
                        </InlineAlert>
                    </div>
                ) : null}
                <VolumesTable volumes={runtime.volumes} onRemove={setRemovingVolume} />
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
                    save.mutate(runtime)
                }}
                onDiscard={discard}
                {...(errorCount > 0
                    ? {
                          blockedReason: `Fix ${String(errorCount)} ${errorCount === 1 ? 'problem' : 'problems'} to save.`,
                      }
                    : {})}
            />

            <AddVolumeSheet
                open={addingVolume}
                onOpenChange={setAddingVolume}
                nodes={nodes}
                onAdd={(volume) => {
                    update((current) => ({ ...current, volumes: [...current.volumes, volume] }))
                }}
            />

            <ConfirmDialog
                open={removingVolume !== null}
                onOpenChange={(open) => {
                    if (!open) setRemovingVolume(null)
                }}
                title={`Remove the volume at ${removingVolume?.mountPath ?? ''}?`}
                consequence="When you save, the volume is detached and its data is deleted. This cannot be undone."
                confirmLabel="Remove volume"
                destructive
                onConfirm={() => {
                    const target = removingVolume
                    if (target) {
                        update((current) => ({
                            ...current,
                            volumes: current.volumes.filter((volume) => volume.id !== target.id),
                        }))
                    }
                }}
            />
        </>
    )
}

// ── port (real) ──────────────────────────────────────────────────────────────

function PortPanel({
    projectId,
    serviceId,
    serviceName,
    port,
}: {
    projectId: string
    serviceId: string
    serviceName: string
    port: number | null
}) {
    const [open, setOpen] = useState(false)
    return (
        <Panel
            title="Network port"
            description="The port the service listens on inside its container."
            actions={
                <Button
                    size="sm"
                    onClick={() => {
                        setOpen(true)
                    }}
                >
                    Change port
                </Button>
            }
            padded
        >
            <KeyValueList
                items={[{ label: 'Port', value: port === null ? 'None' : String(port), mono: port !== null }]}
            />
            <PortSheet
                key={String(port)}
                open={open}
                onOpenChange={setOpen}
                projectId={projectId}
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
    projectId,
    serviceId,
    serviceName,
    port,
}: {
    open: boolean
    onOpenChange: (open: boolean) => void
    projectId: string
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
    // Real: the same mutation the service overview uses.
    const save = useUpdateServiceById(
        serviceId,
        { label: 'Save port', success: 'Port saved' },
        {
            onSuccess: () => {
                onOpenChange(false)
            },
        }
    )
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
                save.mutate({ port: values.port.trim() === '' ? null : Number(values.port) })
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

// ── scaling preview ──────────────────────────────────────────────────────────

const percent = (value: number) => `${String(Math.round(value))}%`
const count = (value: number) => String(Math.round(value))

function ScalingPreview({ serviceId, runtime }: { serviceId: string; runtime: RuntimeConfig }) {
    const load = useMemo(
        () => demandSeries(`demand:${serviceId}`, MINUTES, { base: 150, swing: 110, jitter: 30, min: 10 }),
        [serviceId]
    )
    const times = useMemo(() => timeline(MINUTES, STEP_MS), [])
    const { autoscale } = runtime
    const result = useMemo(
        () =>
            simulateScaling(load, {
                enabled: autoscale.enabled,
                min: autoscale.min,
                max: autoscale.max,
                targetCpu: autoscale.targetCpu,
                scaleDownDelayMin: autoscale.scaleDownDelayMin,
                replicas: runtime.replicas,
            }),
        [load, autoscale, runtime.replicas]
    )
    const target = useMemo(() => result.cpu.map(() => autoscale.targetCpu), [result.cpu, autoscale.targetCpu])

    if (!autoscale.enabled) {
        return (
            <p className="text-muted-foreground text-sm">
                Fixed at {runtime.replicas} {runtime.replicas === 1 ? 'replica' : 'replicas'}. Turn on
                autoscaling to preview how the count follows demand.
            </p>
        )
    }
    return (
        <div className="space-y-2">
            <p className="text-muted-foreground text-sm">
                Preview: the policy replayed against a sample hour of demand. It is not your real traffic.
            </p>
            <div className="grid gap-6 xl:grid-cols-2">
                <MetricChart
                    title="Replicas under sample demand"
                    times={times}
                    series={[{ id: 'replicas', label: 'Replicas', values: result.replicas, tone: 'live' }]}
                    format={count}
                    min={0}
                    filled={false}
                />
                <MetricChart
                    title="CPU per replica under sample demand"
                    times={times}
                    series={[
                        { id: 'cpu', label: 'CPU', values: result.cpu, tone: 'live' },
                        { id: 'target', label: 'Target', values: target, tone: 'idle' },
                    ]}
                    format={percent}
                    max={100}
                    filled={false}
                />
            </div>
        </div>
    )
}

// ── placement ────────────────────────────────────────────────────────────────

interface NodeRow {
    node: ClusterNode
    matches: boolean
}

function PlacementPanel({
    constraints,
    replicas,
    nodes,
    matching,
    errors,
    onChange,
}: {
    constraints: Constraint[]
    replicas: number
    nodes: ClusterNode[]
    matching: ClusterNode[]
    errors: Record<string, string>
    onChange: (constraints: Constraint[]) => void
}) {
    const patch = (id: string, change: Partial<Constraint>) => {
        onChange(constraints.map((entry) => (entry.id === id ? { ...entry, ...change } : entry)))
    }
    const rows: NodeRow[] = nodes.map((node) => ({
        node,
        matches: matching.some((entry) => entry.name === node.name),
    }))
    const columns: DataTableColumn<NodeRow>[] = [
        {
            id: 'node',
            header: 'Node',
            primary: true,
            cell: (row) => <span className="font-mono text-sm">{row.node.name}</span>,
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
            id: 'match',
            header: 'Placement',
            cell: (row) =>
                row.matches ? (
                    <StatusMark tone="live" word="Eligible" />
                ) : (
                    <StatusMark tone="idle" word="Excluded" />
                ),
        },
    ]
    return (
        <Panel
            title="Placement"
            description="Restrict which nodes may run this service, by node label."
            meta={`${String(matching.length)} of ${String(nodes.length)} nodes eligible`}
            actions={
                <>
                    <PreviewBadge />
                    <Button
                        size="sm"
                        iconStart={<Plus />}
                        onClick={() => {
                            onChange([
                                ...constraints,
                                { id: nextId('constraint'), key: '', op: 'equals', value: '' },
                            ])
                        }}
                    >
                        Add constraint
                    </Button>
                </>
            }
        >
            <div className="space-y-4 p-4">
                {constraints.length === 0 ? (
                    <p className="text-muted-foreground text-sm">
                        No constraints: any node may run this service.
                    </p>
                ) : (
                    <ul className="space-y-3">
                        {constraints.map((constraint, index) => (
                            <li
                                key={constraint.id}
                                className="grid items-start gap-2 sm:grid-cols-[1fr_8rem_1fr_auto]"
                            >
                                <Field
                                    label={`Label of constraint ${String(index + 1)}`}
                                    hideLabel
                                    error={errors[constraint.id]}
                                >
                                    <TextInput
                                        mono
                                        autoComplete="off"
                                        placeholder="zone"
                                        value={constraint.key}
                                        onChange={(event) => {
                                            patch(constraint.id, { key: event.target.value })
                                        }}
                                    />
                                </Field>
                                <Select
                                    aria-label={`Condition of constraint ${String(index + 1)}`}
                                    value={constraint.op}
                                    options={OP_OPTIONS}
                                    onValueChange={(next) => {
                                        patch(constraint.id, {
                                            op: next === 'not-equals' ? 'not-equals' : 'equals',
                                        })
                                    }}
                                />
                                <Field label={`Value of constraint ${String(index + 1)}`} hideLabel>
                                    <TextInput
                                        mono
                                        autoComplete="off"
                                        placeholder="eu-west"
                                        value={constraint.value}
                                        onChange={(event) => {
                                            patch(constraint.id, { value: event.target.value })
                                        }}
                                    />
                                </Field>
                                <IconButton
                                    aria-label={`Remove constraint ${constraint.key || String(index + 1)}`}
                                    onClick={() => {
                                        onChange(constraints.filter((entry) => entry.id !== constraint.id))
                                    }}
                                >
                                    <Trash2 />
                                </IconButton>
                            </li>
                        ))}
                    </ul>
                )}
                {matching.length === 0 && nodes.length > 0 && replicas > 0 ? (
                    <InlineAlert tone="danger" title="No node matches these constraints">
                        The service could not be scheduled. Relax a constraint or add the label to a
                        node.
                    </InlineAlert>
                ) : null}
            </div>
            <DataTable
                caption="Nodes and whether they can run this service"
                rows={rows}
                getRowId={(row) => row.node.name}
                columns={columns}
                maxHeight="none"
                empty={<EmptyState title="No nodes registered" hint="Add a node under Fleet to place services on it." />}
            />
        </Panel>
    )
}

// ── volumes ──────────────────────────────────────────────────────────────────

function VolumesTable({
    volumes,
    onRemove,
}: {
    volumes: VolumeConfig[]
    onRemove: (volume: VolumeConfig) => void
}) {
    const columns: DataTableColumn<VolumeConfig>[] = [
        {
            id: 'mount',
            header: 'Mount path',
            primary: true,
            cell: (volume) => <span className="font-mono text-sm">{volume.mountPath}</span>,
        },
        {
            id: 'size',
            header: 'Size',
            align: 'end',
            cell: (volume) => <span className="tabular-nums">{volume.sizeGiB} GiB</span>,
        },
        {
            id: 'node',
            header: 'Pinned to',
            hideBelow: 'sm',
            cell: (volume) => volume.node ?? 'Any node',
        },
    ]
    return (
        <DataTable
            caption="Persistent volumes"
            rows={volumes}
            getRowId={(volume) => volume.id}
            columns={columns}
            maxHeight="none"
            empty={
                <EmptyState
                    title="No persistent volumes"
                    hint="Files written inside the container are lost on restart. Add a volume to keep uploads or a local database."
                />
            }
            rowActions={(volume) => [
                {
                    label: 'Remove volume',
                    tone: 'danger',
                    onSelect: () => {
                        onRemove(volume)
                    },
                },
            ]}
            rowActionsLabel={(volume) => `Actions for the volume at ${volume.mountPath}`}
        />
    )
}

function AddVolumeSheet({
    open,
    onOpenChange,
    nodes,
    onAdd,
}: {
    open: boolean
    onOpenChange: (open: boolean) => void
    nodes: ClusterNode[]
    onAdd: (volume: VolumeConfig) => void
}) {
    const form = useFormState({
        initial: { mountPath: '', size: '10', node: 'any' },
        rules: {
            mountPath: [
                rules.required('Enter the path inside the container'),
                (value: string) =>
                    value.trim().startsWith('/') ? undefined : 'Start the path with /, like /data',
            ],
            size: [
                (value: string) =>
                    /^\d+$/.test(value.trim()) && Number(value) >= 1
                        ? undefined
                        : 'Enter a whole number of GiB, at least 1',
            ],
        },
    })
    const options = [
        { value: 'any', label: 'Any node' },
        ...nodes.map((node) => ({ value: node.name, label: node.name })),
    ]
    return (
        <FormSheet
            open={open}
            onOpenChange={(next) => {
                if (!next) form.reset()
                onOpenChange(next)
            }}
            title="Add a volume"
            description="The volume is created when you save the runtime settings."
            submitLabel="Add volume"
            onSubmit={form.submit((values) => {
                onAdd({
                    id: nextId('vol'),
                    mountPath: values.mountPath.trim(),
                    sizeGiB: Number(values.size),
                    node: values.node === 'any' ? null : values.node,
                })
                form.reset()
                onOpenChange(false)
            })}
        >
            <div className="space-y-4">
                <Field label="Mount path" error={form.error('mountPath')} required>
                    <TextInput {...form.bind('mountPath')} mono autoComplete="off" placeholder="/var/lib/data" />
                </Field>
                <Field label="Size in GiB" error={form.error('size')} required>
                    <TextInput {...form.bind('size')} inputMode="numeric" autoComplete="off" />
                </Field>
                <Field
                    label="Pin to a node"
                    hint="A volume lives on one node. Pin it to keep the service on that node; leave it on any node to let the scheduler choose."
                >
                    <Select
                        value={form.values.node}
                        options={options}
                        onValueChange={(next) => {
                            form.set('node', next)
                        }}
                    />
                </Field>
            </div>
        </FormSheet>
    )
}
