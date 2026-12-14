'use client'

import type { FleetAllocation, FleetNode } from '@deployer/bff-contracts'
import {
    errorMessage,
    Field,
    FormSheet,
    RadioGroup,
    Select,
    Switch,
    Textarea,
    TextInput,
    useFormState,
} from '@deployer/ui/dashboard'

import {
    useSaveAllocation,
    useSetCapacity,
    useUpdateNode,
} from '@/domains/fleet/hooks'
import {
    editableLabels,
    labelsPatch,
    labelsToText,
} from '@/domains/fleet/models/label-patch'

type Parsed = { ok: true; value: number | null } | { ok: false }

/** Empty means "none"; otherwise a whole number of at least `min`. */
function parseWhole(text: string, min: number): Parsed {
    const trimmed = text.trim()
    if (trimmed === '') return { ok: true, value: null }
    const value = Number(trimmed)
    return Number.isInteger(value) && value >= min
        ? { ok: true, value }
        : { ok: false }
}

/** The node's own ceiling: the most CPU and memory the scheduler may commit here. */
export function CeilingSheet({
    node,
    onClose,
}: {
    node: FleetNode
    onClose: () => void
}) {
    const save = useSetCapacity()
    const form = useFormState({
        initial: {
            cpu: node.ceilingCpuMillicores?.toString() ?? '',
            memory: node.ceilingMemoryMb?.toString() ?? '',
        },
    })
    const submit = form.submit((values) => {
        const cpu = parseWhole(values.cpu, 1)
        const memory = parseWhole(values.memory, 1)
        if (!cpu.ok || !memory.ok) {
            form.setServerErrors({
                ...(cpu.ok
                    ? {}
                    : {
                          cpu: 'Enter a whole number of 1 or more, or leave it empty',
                      }),
                ...(memory.ok
                    ? {}
                    : {
                          memory: 'Enter a whole number of 1 or more, or leave it empty',
                      }),
            })
            return
        }
        save.mutate(
            {
                serverNodeId: node.id,
                maxCpuMillicores: cpu.value,
                maxMemoryMb: memory.value,
            },
            { onSuccess: onClose }
        )
    })
    return (
        <FormSheet
            open
            onOpenChange={(open) => {
                if (!open) onClose()
            }}
            title={`Set the ceiling for ${node.name}`}
            description="The most this node may commit to services. Leave a field empty for no ceiling."
            submitLabel="Save ceiling"
            pending={save.pending}
            onSubmit={submit}
            error={save.error ? errorMessage(save.error) : undefined}
        >
            <Field
                label="CPU (millicores)"
                hint="1000 is one vCPU. Leave empty for no ceiling."
                error={form.error('cpu')}
                optional
            >
                <TextInput
                    {...form.bind('cpu')}
                    inputMode="numeric"
                    autoComplete="off"
                />
            </Field>
            <Field
                label="Memory (MiB)"
                hint="Leave empty for no ceiling."
                error={form.error('memory')}
                optional
            >
                <TextInput
                    {...form.bind('memory')}
                    inputMode="numeric"
                    autoComplete="off"
                />
            </Field>
        </FormSheet>
    )
}

const MODES = [
    {
        value: 'shared_slice',
        label: 'Shared slice',
        description: 'Services share the node with others.',
    },
    {
        value: 'dedicated_slice',
        label: 'Dedicated slice',
        description: 'A reserved part of the node.',
    },
    {
        value: 'dedicated_full',
        label: 'Dedicated node',
        description: 'The whole node is reserved.',
    },
] as const

type Mode = FleetAllocation['mode']

function isMode(value: string): value is Mode {
    return MODES.some((mode) => mode.value === value)
}

/** The budget committed on this node: what services may use of it. */
export function BudgetSheet({
    node,
    allocation,
    onClose,
}: {
    node: FleetNode
    allocation: FleetAllocation | null
    onClose: () => void
}) {
    const save = useSaveAllocation()
    const form = useFormState({
        initial: {
            mode: allocation?.mode ?? 'shared_slice',
            cpu: allocation?.cpuMillicores.toString() ?? '0',
            memory: allocation?.memoryMb.toString() ?? '0',
            services: allocation?.maxServices?.toString() ?? '',
            enabled: allocation?.isEnabled ?? true,
        },
    })
    const submit = form.submit((values) => {
        const cpu = parseWhole(values.cpu, 0)
        const memory = parseWhole(values.memory, 0)
        const services = parseWhole(values.services, 0)
        if (
            !cpu.ok ||
            cpu.value === null ||
            !memory.ok ||
            memory.value === null ||
            !services.ok
        ) {
            form.setServerErrors({
                ...(cpu.ok && cpu.value !== null
                    ? {}
                    : { cpu: 'Enter a whole number of 0 or more' }),
                ...(memory.ok && memory.value !== null
                    ? {}
                    : { memory: 'Enter a whole number of 0 or more' }),
                ...(services.ok
                    ? {}
                    : {
                          services:
                              'Enter a whole number of 0 or more, or leave it empty',
                      }),
            })
            return
        }
        if (!isMode(values.mode)) return
        save.mutate(
            {
                serverNodeId: node.id,
                mode: values.mode,
                cpuMillicores: cpu.value,
                memoryMb: memory.value,
                maxServices: services.value,
                isEnabled: values.enabled,
            },
            { onSuccess: onClose }
        )
    })
    return (
        <FormSheet
            open
            onOpenChange={(open) => {
                if (!open) onClose()
            }}
            title={`Budget on ${node.name}`}
            description="What services may commit on this node. A disabled budget is kept but the scheduler ignores it."
            submitLabel="Save budget"
            pending={save.pending}
            onSubmit={submit}
            error={save.error ? errorMessage(save.error) : undefined}
        >
            <Field label="Mode" group>
                <RadioGroup
                    value={form.values.mode}
                    onValueChange={(mode) => {
                        form.set('mode', mode as typeof form.values.mode)
                    }}
                    options={MODES.map((mode) => ({ ...mode }))}
                />
            </Field>
            <Field
                label="CPU (millicores)"
                hint="1000 is one vCPU. Use 0 for none."
                error={form.error('cpu')}
                required
            >
                <TextInput
                    {...form.bind('cpu')}
                    inputMode="numeric"
                    autoComplete="off"
                />
            </Field>
            <Field
                label="Memory (MiB)"
                hint="Use 0 for none."
                error={form.error('memory')}
                required
            >
                <TextInput
                    {...form.bind('memory')}
                    inputMode="numeric"
                    autoComplete="off"
                />
            </Field>
            <Field
                label="Most services"
                hint="Leave empty for no limit."
                optional
                error={form.error('services')}
            >
                <TextInput
                    {...form.bind('services')}
                    inputMode="numeric"
                    autoComplete="off"
                />
            </Field>
            <Switch
                checked={form.values.enabled}
                onCheckedChange={(enabled) => {
                    form.set('enabled', enabled)
                }}
                label="Budget enabled"
                description="Turn it off to keep the numbers without letting the scheduler use them."
            />
        </FormSheet>
    )
}

const ROLES = [
    { value: 'both', label: 'Control and worker' },
    { value: 'control', label: 'Control only' },
    { value: 'worker', label: 'Worker only' },
] as const

type PlatformRole = 'both' | 'control' | 'worker'

function isRole(value: string): value is PlatformRole {
    return ROLES.some((role) => role.value === value)
}

/** The node's platform role, ingress flag and scheduling labels. */
export function NodeSettingsSheet({
    node,
    onClose,
}: {
    node: FleetNode
    onClose: () => void
}) {
    const save = useUpdateNode()
    const form = useFormState({
        initial: {
            role: node.platformRole ?? 'both',
            ingress: node.isIngress,
            labels: labelsToText(editableLabels(node.labels)),
        },
    })
    const submit = form.submit((values) => {
        const patch = labelsPatch(editableLabels(node.labels), values.labels)
        if (!patch.ok) {
            form.setServerErrors({ labels: patch.error })
            return
        }
        if (node.swarmNodeId === null || !isRole(values.role)) return
        save.mutate(
            {
                nodeId: node.swarmNodeId,
                platformRole: values.role,
                ingress: values.ingress,
                ...(Object.keys(patch.patch).length === 0
                    ? {}
                    : { labels: patch.patch }),
            },
            { onSuccess: onClose }
        )
    })
    return (
        <FormSheet
            open
            onOpenChange={(open) => {
                if (!open) onClose()
            }}
            title={`Settings for ${node.name}`}
            description="Where the platform places its own work, and the labels your services can target."
            submitLabel="Save node settings"
            pending={save.pending}
            onSubmit={submit}
            error={save.error ? errorMessage(save.error) : undefined}
        >
            <Field
                label="Platform role"
                hint="Where the platform may run its own services on this node."
            >
                <Select
                    value={form.values.role}
                    onValueChange={(role) => {
                        form.set('role', role as typeof form.values.role)
                    }}
                    options={ROLES}
                />
            </Field>
            <Switch
                checked={form.values.ingress}
                onCheckedChange={(ingress) => {
                    form.set('ingress', ingress)
                }}
                label="Serves public traffic"
                description="Mark the node as an ingress node."
            />
            <Field
                label="Labels"
                hint="One key=value per line. Delete a line to remove that label."
                error={form.error('labels')}
            >
                <Textarea {...form.bind('labels')} mono rows={6} />
            </Field>
        </FormSheet>
    )
}
