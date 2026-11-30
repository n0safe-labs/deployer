'use client'

import { useState } from 'react'

import { PreviewBadge } from '@/mocks/preview-note'

import {
    Button,
    ConfirmDialog,
    DataTable,
    EmptyState,
    Field,
    FormSheet,
    Panel,
    rules,
    Select,
    TextInput,
    useFormState,
    type DataTableColumn,
} from '@deployer/ui/dashboard'

import { useTopologyMutation, type ApplyTopology } from '../hooks'
import { addPort, addProcess, confirmPort, removePort, removeProcess, updatePort, updateProcess } from '../state'
import { EXPOSURE_LABEL, EXPOSURES, type Exposure, type PortDecl, type ProcessDecl, type ServiceTopology } from '../types'
import { ConfidenceBar, ExposureLabel, PortChip, SourceLabel } from './atoms'
import {
    EXPOSURE_HELP,
    EXPOSURE_OPTIONS,
    PROCESS_TYPE_OPTIONS,
    PROCESS_TYPES,
    PROTOCOL_OPTIONS,
    PROTOCOLS,
    pick,
    wholeNumber,
    wholeNumberRule,
} from './shared'

interface PanelProps {
    service: ServiceTopology
    apply: ApplyTopology
}

// ── processes ────────────────────────────────────────────────────────────────

type ProcessValues = { name: string; type: string; command: string; replicas: string; componentId: string }

function ProcessSheet({ service, apply, editing, onClose }: PanelProps & { editing: ProcessDecl | null; onClose: () => void }) {
    const form = useFormState<ProcessValues>({
        initial: {
            name: editing?.name ?? '',
            type: editing?.type ?? 'web',
            command: editing?.command ?? '',
            replicas: String(editing?.replicas ?? 1),
            componentId: editing?.componentId ?? service.components[0]?.id ?? '',
        },
        rules: {
            name: [rules.required('Enter a name, like web or worker'), rules.matches(/^[a-z][a-z0-9-]*$/, 'Use lowercase letters, numbers and dashes')],
            replicas: [wholeNumberRule('Enter a whole number, 0 or more')],
        },
    })
    const save = useTopologyMutation<ProcessValues>(apply, {
        label: editing ? 'Save process' : 'Add process',
        success: editing ? 'Process saved' : 'Process added',
        change: (state, values) => {
            const patch = {
                name: values.name.trim(),
                type: pick(PROCESS_TYPES, values.type, 'web'),
                command: values.command.trim() === '' ? null : values.command.trim(),
                replicas: wholeNumber(values.replicas) ?? 0,
            }
            return editing
                ? updateProcess(state, service.serviceId, editing.id, patch)
                : addProcess(state, service.serviceId, { ...patch, componentId: values.componentId })
        },
        onSuccess: onClose,
    })
    return (
        <FormSheet
            open
            onOpenChange={(next) => {
                if (!next) onClose()
            }}
            title={editing ? `Edit process ${editing.name}` : 'Add a process'}
            description="A process is one command the service runs. Ports belong to a process."
            submitLabel={editing ? 'Save process' : 'Add process'}
            pending={save.pending}
            onSubmit={form.submit((values) => {
                save.mutate(values)
            })}
        >
            <div className="space-y-4">
                <Field label="Name" error={form.error('name')} required>
                    <TextInput {...form.bind('name')} mono autoComplete="off" />
                </Field>
                <Field label="Type">
                    <Select value={form.values.type} onValueChange={(next) => { form.set('type', next) }} options={PROCESS_TYPE_OPTIONS} />
                </Field>
                {!editing && service.components.length > 1 ? (
                    <Field label="Component" hint="The part of the service that runs it.">
                        <Select
                            value={form.values.componentId}
                            onValueChange={(next) => { form.set('componentId', next) }}
                            options={service.components.map((component) => ({ value: component.id, label: component.name }))}
                        />
                    </Field>
                ) : null}
                <Field label="Command" hint="Leave empty to use the command the image already defines." error={form.error('command')} optional>
                    <TextInput {...form.bind('command')} mono autoComplete="off" />
                </Field>
                <Field label="Replicas" error={form.error('replicas')} required>
                    <TextInput {...form.bind('replicas')} inputMode="numeric" mono autoComplete="off" />
                </Field>
            </div>
        </FormSheet>
    )
}

export function ProcessesPanel({ service, apply }: PanelProps) {
    const [sheet, setSheet] = useState<{ editing: ProcessDecl | null } | null>(null)
    const [removing, setRemoving] = useState<ProcessDecl | null>(null)
    const remove = useTopologyMutation<string>(apply, {
        label: 'Remove process',
        success: 'Process removed',
        change: (state, processId) => removeProcess(state, service.serviceId, processId),
    })
    const componentName = (id: string) => service.components.find((component) => component.id === id)?.name ?? '—'
    const columns: DataTableColumn<ProcessDecl>[] = [
        { id: 'name', header: 'Process', primary: true, cell: (process) => <span className="font-mono">{process.name}</span> },
        { id: 'type', header: 'Type', cell: (process) => PROCESS_TYPE_OPTIONS.find((option) => option.value === process.type)?.label ?? process.type },
        { id: 'component', header: 'Component', hideBelow: 'md', cell: (process) => componentName(process.componentId) },
        {
            id: 'command',
            header: 'Command',
            hideBelow: 'lg',
            cell: (process) => (process.command ? <span className="font-mono text-sm">{process.command}</span> : <span className="text-muted-foreground">Image default</span>),
        },
        { id: 'replicas', header: 'Replicas', align: 'end', cell: (process) => process.replicas },
    ]
    return (
        <Panel
            title="Processes"
            meta={String(service.processes.length)}
            actions={
                <div className="flex items-center gap-2">
                    <PreviewBadge />
                    <Button onClick={() => { setSheet({ editing: null }) }}>Add process</Button>
                </div>
            }
        >
            <DataTable
                caption="Processes of this service"
                rows={service.processes}
                getRowId={(process) => process.id}
                columns={columns}
                maxHeight="none"
                empty={<EmptyState title="No process yet" hint="A process is a command the service runs. Add one, or run the detector below to find them in a Procfile or package.json." />}
                rowActions={(process) => [
                    { label: 'Edit process', onSelect: () => { setSheet({ editing: process }) } },
                    { label: 'Remove process', tone: 'danger', separatorBefore: true, onSelect: () => { setRemoving(process) } },
                ]}
                rowActionsLabel={(process) => `Actions for process ${process.name}`}
            />
            {sheet ? <ProcessSheet service={service} apply={apply} editing={sheet.editing} onClose={() => { setSheet(null) }} /> : null}
            <ConfirmDialog
                open={removing !== null}
                onOpenChange={(open) => { if (!open) setRemoving(null) }}
                title={`Remove process ${removing?.name ?? ''}?`}
                consequence="The ports it opened and the bindings that point at them are removed too."
                confirmLabel="Remove process"
                destructive
                onConfirm={() => (removing ? remove.mutateAsync(removing.id) : undefined)}
            />
        </Panel>
    )
}

// ── ports ────────────────────────────────────────────────────────────────────

type PortValues = { name: string; number: string; protocol: string; exposure: string; published: string; processId: string }

function PortSheet({ service, apply, editing, onClose }: PanelProps & { editing: PortDecl | null; onClose: () => void }) {
    const form = useFormState<PortValues>({
        initial: {
            name: editing?.name ?? '',
            number: editing ? String(editing.number) : '',
            protocol: editing?.protocol ?? 'http',
            exposure: editing?.exposure ?? 'project',
            published: editing && editing.publishedAs !== null ? String(editing.publishedAs) : '',
            processId: editing?.processId ?? service.processes[0]?.id ?? '',
        },
        rules: {
            name: [rules.required('Enter a name, like http or postgres'), rules.matches(/^[a-z][a-z0-9-]*$/, 'Use lowercase letters, numbers and dashes')],
            number: [rules.required('Enter the port number'), rules.port()],
            published: [rules.port()],
        },
    })
    const exposure = pick<Exposure>(EXPOSURES, form.values.exposure, 'project')
    const save = useTopologyMutation<PortValues>(apply, {
        label: editing ? 'Save port' : 'Add port',
        success: editing ? 'Port saved' : 'Port added',
        change: (state, values) => {
            const common = {
                name: values.name.trim(),
                number: Number(values.number),
                protocol: pick(PROTOCOLS, values.protocol, 'http'),
                exposure: pick<Exposure>(EXPOSURES, values.exposure, 'project'),
                publishedAs: values.published.trim() === '' ? null : Number(values.published),
                confidence: 1,
                confirmed: true,
            }
            return editing
                ? updatePort(state, service.serviceId, editing.id, common)
                : addPort(state, service.serviceId, { ...common, processId: values.processId, source: 'declared' })
        },
        onSuccess: onClose,
    })
    const noProcess = !editing && service.processes.length === 0
    return (
        <FormSheet
            open
            onOpenChange={(next) => {
                if (!next) onClose()
            }}
            title={editing ? `Edit port ${editing.name}` : 'Add a port'}
            description="A port you add or edit is confirmed: the platform stops treating it as a guess."
            submitLabel={editing ? 'Save port' : 'Add port'}
            pending={save.pending}
            submitDisabled={noProcess}
            onSubmit={form.submit((values) => {
                save.mutate(values)
            })}
        >
            <div className="space-y-4">
                {noProcess ? <p className="text-sm">Add a process first: a port is opened by a process.</p> : null}
                <Field label="Name" hint="What the port is for: http, postgres, metrics." error={form.error('name')} required>
                    <TextInput {...form.bind('name')} mono autoComplete="off" />
                </Field>
                <Field label="Port number" error={form.error('number')} required>
                    <TextInput {...form.bind('number')} inputMode="numeric" mono autoComplete="off" />
                </Field>
                <Field label="Protocol">
                    <Select value={form.values.protocol} onValueChange={(next) => { form.set('protocol', next) }} options={PROTOCOL_OPTIONS} />
                </Field>
                <Field label="Who can reach it" hint={EXPOSURE_HELP[exposure]}>
                    <Select value={exposure} onValueChange={(next) => { form.set('exposure', next) }} options={EXPOSURE_OPTIONS} />
                </Field>
                <Field label="Published node port" hint="Open the port on the machine itself. Leave empty to keep it off the node's network." error={form.error('published')} optional>
                    <TextInput {...form.bind('published')} inputMode="numeric" mono autoComplete="off" />
                </Field>
                {editing ? null : (
                    <Field label="Opened by">
                        <Select
                            value={form.values.processId}
                            onValueChange={(next) => { form.set('processId', next) }}
                            options={service.processes.map((process) => ({ value: process.id, label: process.name }))}
                            placeholder="Choose a process"
                        />
                    </Field>
                )}
            </div>
        </FormSheet>
    )
}

export function PortsPanel({ service, apply }: PanelProps) {
    const [sheet, setSheet] = useState<{ editing: PortDecl | null } | null>(null)
    const [removing, setRemoving] = useState<PortDecl | null>(null)
    const confirm = useTopologyMutation<string>(apply, {
        label: 'Confirm port',
        success: 'Port confirmed',
        change: (state, portId) => confirmPort(state, service.serviceId, portId),
    })
    const remove = useTopologyMutation<string>(apply, {
        label: 'Remove port',
        success: 'Port removed',
        change: (state, portId) => removePort(state, service.serviceId, portId),
    })
    const confident = service.ports.filter((port) => !port.confirmed && port.source !== 'declared' && port.confidence >= 0.85)
    const confirmConfident = useTopologyMutation<string[]>(apply, {
        label: 'Confirm detected ports',
        success: (ids) => `${String(ids.length)} ${ids.length === 1 ? 'port' : 'ports'} confirmed`,
        change: (state, ids) => ids.reduce((next, id) => confirmPort(next, service.serviceId, id), state),
    })
    const processName = (id: string) => service.processes.find((process) => process.id === id)?.name ?? '—'

    const columns: DataTableColumn<PortDecl>[] = [
        { id: 'port', header: 'Port', primary: true, cell: (port) => <PortChip port={port} /> },
        { id: 'protocol', header: 'Protocol', hideBelow: 'md', cell: (port) => port.protocol },
        { id: 'exposure', header: 'Reaches', cell: (port) => <ExposureLabel exposure={port.exposure} /> },
        { id: 'published', header: 'Node port', align: 'end', hideBelow: 'lg', cell: (port) => port.publishedAs ?? '—' },
        { id: 'process', header: 'Process', hideBelow: 'md', cell: (port) => <span className="font-mono text-sm">{processName(port.processId)}</span> },
        {
            id: 'source',
            header: 'Where it came from',
            hideBelow: 'sm',
            cell: (port) => (
                <div className="flex flex-col gap-1">
                    <SourceLabel source={port.source} />
                    <ConfidenceBar port={port} />
                </div>
            ),
        },
    ]
    return (
        <Panel
            title="Ports"
            meta={String(service.ports.length)}
            description={`Exposure goes from "${EXPOSURE_LABEL.process}" to "${EXPOSURE_LABEL.public}". A detected port is only a suggestion until you confirm it.`}
            actions={
                <div className="flex flex-wrap items-center gap-2">
                    <PreviewBadge />
                    <Button
                        disabled={confident.length === 0}
                        loading={confirmConfident.pending}
                        onClick={() => { confirmConfident.mutate(confident.map((port) => port.id)) }}
                    >
                        Confirm all above 85%
                    </Button>
                    <Button onClick={() => { setSheet({ editing: null }) }}>Add port</Button>
                </div>
            }
        >
            <DataTable
                caption="Ports of this service"
                rows={service.ports}
                getRowId={(port) => port.id}
                columns={columns}
                maxHeight="none"
                empty={<EmptyState title="No port yet" hint="A service with no port cannot be reached. Run the detector below, or add one by hand." />}
                rowActions={(port) => [
                    ...(port.confirmed || port.source === 'declared'
                        ? []
                        : [{ label: 'Confirm detection', onSelect: () => { confirm.mutate(port.id) } }]),
                    { label: 'Edit port', onSelect: () => { setSheet({ editing: port }) } },
                    { label: 'Remove port', tone: 'danger' as const, separatorBefore: true, onSelect: () => { setRemoving(port) } },
                ]}
                rowActionsLabel={(port) => `Actions for port ${port.name} ${String(port.number)}`}
            />
            {sheet ? <PortSheet service={service} apply={apply} editing={sheet.editing} onClose={() => { setSheet(null) }} /> : null}
            <ConfirmDialog
                open={removing !== null}
                onOpenChange={(open) => { if (!open) setRemoving(null) }}
                title={`Remove port ${removing ? `${removing.name} ${String(removing.number)}` : ''}?`}
                consequence="Bindings and routers that use it are removed with it, so whatever connects through it stops working."
                confirmLabel="Remove port"
                destructive
                onConfirm={() => (removing ? remove.mutateAsync(removing.id) : undefined)}
            />
        </Panel>
    )
}
