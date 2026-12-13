'use client'

import { Plus, Trash2 } from 'lucide-react'
import { useState } from 'react'

import type {
    MetricCatalogEntry,
    MetricCatalogService,
    ObservabilityDashboard,
    ObservabilityDashboardAggregation,
    ObservabilityDashboardPanelKind,
    ObservabilityDashboardUpdate,
} from '@deployer/bff-contracts'
import {
    Button,
    Checkbox,
    Field,
    IconButton,
    Panel,
    Select,
    TextInput,
} from '@deployer/ui/dashboard'

import { RANGE_PRESETS } from '@/domains/platform-metrics/models/observability.model'

interface PanelDraft {
    key: string
    title: string
    kind: ObservabilityDashboardPanelKind
    metric: string
    serviceId: string | null
    aggregation: ObservabilityDashboardAggregation
    stepSeconds: number | null
    options: Record<string, unknown>
}

const KINDS: readonly {
    value: ObservabilityDashboardPanelKind
    label: string
}[] = [
    { value: 'line', label: 'Line' },
    { value: 'stat', label: 'Stat' },
    { value: 'table', label: 'Table' },
]

const AGGREGATIONS: readonly {
    value: ObservabilityDashboardAggregation
    label: string
}[] = [
    { value: 'avg', label: 'Average' },
    { value: 'min', label: 'Minimum' },
    { value: 'max', label: 'Maximum' },
    { value: 'sum', label: 'Sum' },
]

const STEPS = [60, 300, 900, 3_600] as const

let panelSequence = 0
function nextKey(): string {
    panelSequence += 1
    return `panel-${String(panelSequence)}`
}

function toDraft(panel: ObservabilityDashboard['panels'][number]): PanelDraft {
    return {
        key: panel.id,
        title: panel.title,
        kind: panel.kind,
        metric: panel.metric,
        serviceId: panel.serviceId,
        aggregation: panel.aggregation,
        stepSeconds: panel.stepSeconds,
        options: panel.options,
    }
}

/**
 * The saved dashboard's editable copy.
 *
 * The preview below the editor reads the SAVED row, not this draft, so typing
 * does not fire a query per keystroke. Save sends the whole panel set, which is
 * the contract's atomic replace.
 */
export function DashboardEditor({
    dashboard,
    metrics,
    services,
    pending,
    onSave,
    onDelete,
}: {
    dashboard: ObservabilityDashboard
    metrics: readonly MetricCatalogEntry[]
    services: readonly MetricCatalogService[]
    pending: boolean
    onSave: (body: ObservabilityDashboardUpdate) => void
    onDelete: () => void
}) {
    const [name, setName] = useState(dashboard.name)
    const [description, setDescription] = useState(dashboard.description ?? '')
    const [rangeSeconds, setRangeSeconds] = useState(dashboard.timeRangeSeconds)
    const [stepSeconds, setStepSeconds] = useState(dashboard.stepSeconds)
    const [isDefault, setIsDefault] = useState(dashboard.isDefault)
    const [panels, setPanels] = useState<PanelDraft[]>(
        dashboard.panels.map(toDraft)
    )

    const rangeOptions = withCurrent(
        RANGE_PRESETS.map((entry) => ({
            value: String(entry.seconds),
            label: entry.label,
        })),
        String(rangeSeconds),
        `${String(Math.round(rangeSeconds / 60))} min`
    )
    const stepOptions = withCurrent(
        STEPS.map((step) => ({
            value: String(step),
            label: `${String(step)} s`,
        })),
        String(stepSeconds),
        `${String(stepSeconds)} s`
    )
    const canSave =
        name.trim() !== '' &&
        panels.every((panel) => panel.metric !== '') &&
        !pending

    function updatePanel(index: number, patch: Partial<PanelDraft>) {
        setPanels((current) =>
            current.map((panel, at) =>
                at === index ? { ...panel, ...patch } : panel
            )
        )
    }

    function addPanel() {
        const metric = metrics[0]?.name ?? ''
        setPanels((current) => [
            ...current,
            {
                key: nextKey(),
                title: `Panel ${String(current.length + 1)}`,
                kind: 'line',
                metric,
                serviceId: null,
                aggregation: 'avg',
                stepSeconds: null,
                options: {},
            },
        ])
    }

    function save() {
        if (!canSave) return
        onSave({
            name: name.trim(),
            description: description.trim() === '' ? null : description.trim(),
            timeRangeSeconds: rangeSeconds,
            stepSeconds,
            isDefault,
            panels: panels.map((panel, position) => ({
                title: panel.title.trim() || `Panel ${String(position + 1)}`,
                kind: panel.kind,
                metric: panel.metric,
                serviceId: panel.serviceId,
                aggregation: panel.aggregation,
                stepSeconds: panel.stepSeconds,
                position,
                options: panel.options,
            })),
        })
    }

    return (
        <Panel
            title="Edit dashboard"
            description="A dashboard is a saved view: the range and step here are the defaults its panels inherit."
            padded
        >
            <div className="space-y-4">
                <div className="grid gap-3 sm:grid-cols-2">
                    <Field label="Name" required>
                        <TextInput
                            value={name}
                            onChange={(event) => {
                                setName(event.target.value)
                            }}
                        />
                    </Field>
                    <Field label="Description" optional>
                        <TextInput
                            value={description}
                            onChange={(event) => {
                                setDescription(event.target.value)
                            }}
                        />
                    </Field>
                    <Field
                        label="Default range"
                        hint="Panels use this window unless they pin their own step."
                    >
                        <Select
                            value={String(rangeSeconds)}
                            onValueChange={(value) => {
                                setRangeSeconds(Number.parseInt(value, 10))
                            }}
                            options={rangeOptions}
                        />
                    </Field>
                    <Field label="Default step">
                        <Select
                            value={String(stepSeconds)}
                            onValueChange={(value) => {
                                setStepSeconds(Number.parseInt(value, 10))
                            }}
                            options={stepOptions}
                        />
                    </Field>
                </div>

                <Checkbox
                    checked={isDefault}
                    onCheckedChange={setIsDefault}
                    label="Open by default"
                    description="At most one dashboard is the default; saving this as the default clears the previous one."
                />

                <div className="space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                        <h3 className="font-display text-lg font-semibold">
                            Panels
                        </h3>
                        <Button
                            variant="quiet"
                            size="sm"
                            onClick={addPanel}
                            disabled={metrics.length === 0}
                        >
                            <Plus aria-hidden />
                            Add panel
                        </Button>
                    </div>
                    {metrics.length === 0 ? (
                        <p className="text-muted-foreground text-sm">
                            The sampler has no metric yet, so there is nothing a
                            panel could read.
                        </p>
                    ) : panels.length === 0 ? (
                        <p className="text-muted-foreground text-sm">
                            No panel yet. Add one to save a query on this
                            dashboard.
                        </p>
                    ) : (
                        panels.map((panel, index) => (
                            <div
                                key={panel.key}
                                className="border-border space-y-3 rounded-lg border p-3"
                            >
                                <div className="flex items-center justify-between gap-2">
                                    <p className="text-sm font-medium">
                                        Panel {index + 1}
                                    </p>
                                    <IconButton
                                        aria-label={`Remove ${panel.title || `panel ${String(index + 1)}`}`}
                                        variant="quiet"
                                        size="sm"
                                        onClick={() => {
                                            setPanels((current) =>
                                                current.filter(
                                                    (_, at) => at !== index
                                                )
                                            )
                                        }}
                                    >
                                        <Trash2
                                            aria-hidden
                                            className="size-4"
                                        />
                                    </IconButton>
                                </div>
                                <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                                    <Field label="Title">
                                        <TextInput
                                            value={panel.title}
                                            onChange={(event) => {
                                                updatePanel(index, {
                                                    title: event.target.value,
                                                })
                                            }}
                                        />
                                    </Field>
                                    <Field label="Metric">
                                        <Select
                                            value={panel.metric}
                                            onValueChange={(metric) => {
                                                updatePanel(index, { metric })
                                            }}
                                            options={metrics.map((entry) => ({
                                                value: entry.name,
                                                label: entry.name,
                                            }))}
                                        />
                                    </Field>
                                    <Field label="Service">
                                        <Select
                                            value={panel.serviceId ?? 'all'}
                                            onValueChange={(value) => {
                                                updatePanel(index, {
                                                    serviceId:
                                                        value === 'all'
                                                            ? null
                                                            : value,
                                                })
                                            }}
                                            options={[
                                                {
                                                    value: 'all',
                                                    label: 'All services',
                                                },
                                                ...services.map((service) => ({
                                                    value: service.id,
                                                    label: service.name,
                                                })),
                                            ]}
                                        />
                                    </Field>
                                    <Field label="Kind">
                                        <Select
                                            value={panel.kind}
                                            onValueChange={(value) => {
                                                updatePanel(index, {
                                                    kind: value as ObservabilityDashboardPanelKind,
                                                })
                                            }}
                                            options={KINDS}
                                        />
                                    </Field>
                                    <Field label="Aggregation">
                                        <Select
                                            value={panel.aggregation}
                                            onValueChange={(value) => {
                                                updatePanel(index, {
                                                    aggregation:
                                                        value as ObservabilityDashboardAggregation,
                                                })
                                            }}
                                            options={AGGREGATIONS}
                                        />
                                    </Field>
                                    <Field
                                        label="Step"
                                        hint="“Dashboard default” inherits the step above."
                                    >
                                        <Select
                                            value={
                                                panel.stepSeconds === null
                                                    ? 'inherit'
                                                    : String(panel.stepSeconds)
                                            }
                                            onValueChange={(value) => {
                                                updatePanel(index, {
                                                    stepSeconds:
                                                        value === 'inherit'
                                                            ? null
                                                            : Number.parseInt(
                                                                  value,
                                                                  10
                                                              ),
                                                })
                                            }}
                                            options={[
                                                {
                                                    value: 'inherit',
                                                    label: 'Dashboard default',
                                                },
                                                ...STEPS.map((step) => ({
                                                    value: String(step),
                                                    label: `${String(step)} s`,
                                                })),
                                            ]}
                                        />
                                    </Field>
                                </div>
                            </div>
                        ))
                    )}
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2">
                    <Button
                        variant="quiet"
                        onClick={onDelete}
                        disabled={pending}
                    >
                        Delete dashboard
                    </Button>
                    <Button
                        onClick={save}
                        loading={pending}
                        disabled={!canSave}
                    >
                        Save dashboard
                    </Button>
                </div>
            </div>
        </Panel>
    )
}

/** Keep a stored value selectable even when it is not one of today's presets. */
function withCurrent(
    options: { value: string; label: string }[],
    current: string,
    label: string
): { value: string; label: string }[] {
    return options.some((option) => option.value === current)
        ? options
        : [{ value: current, label }, ...options]
}
