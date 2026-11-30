'use client'

import { useMemo, useState } from 'react'

import { AppLink } from '@/lib/app-link'
import { PreviewBadge } from '@/mocks/preview-note'

import {
    Button,
    ConfirmDialog,
    CopyButton,
    DataTable,
    EmptyState,
    Field,
    FormSheet,
    InlineAlert,
    Panel,
    rules,
    Select,
    StatusMark,
    Textarea,
    TextInput,
    useFormState,
    type DataTableColumn,
} from '@deployer/ui/dashboard'

import { useTopologyMutation, type ApplyTopology } from '../hooks'
import { detectPorts, detectProcesses, type DetectedPort, type DetectedProcess, type DetectInput } from '../detect'
import { exposureFindings, findPortConflicts, reachabilityMatrix } from '../graph'
import { connectionUrl, suggestEnvVar, validateAlias } from '../match'
import { addBinding, addProcess, applyDetection, confirmPort, removeBinding, updateBinding } from '../state'
import { ConfidenceBar, PortChip } from './atoms'
import { pick } from './shared'

import type { ProjectTopologyState } from '../seed'
import type { Binding, PortDecl, ServiceTopology } from '../types'

interface PanelProps {
    service: ServiceTopology
    state: ProjectTopologyState
    apply: ApplyTopology
}

// ── the address ──────────────────────────────────────────────────────────────

export function InternalAddress({ service }: { service: ServiceTopology }) {
    return (
        <div className="flex flex-wrap items-center gap-2 text-sm">
            <span className="text-muted-foreground">Other services reach this one at</span>
            <span className="font-mono">{service.internalName}</span>
            <CopyButton value={service.internalName} label="Copy the internal address" />
        </div>
    )
}

// ── warnings ─────────────────────────────────────────────────────────────────

/** Port conflicts and exposure findings for this service only. */
export function FindingsAlerts({ service, state }: Pick<PanelProps, 'service' | 'state'>) {
    const conflicts = findPortConflicts(state.services).filter((conflict) => conflict.services.includes(service.name))
    const findings = exposureFindings(state.services, state.routers, state.loadBalancers).filter((finding) => finding.serviceId === service.serviceId)
    const notes = findings.filter((finding) => finding.severity === 'info')
    const loud = findings.filter((finding) => finding.severity !== 'info')
    if (conflicts.length === 0 && findings.length === 0) return null
    return (
        <div className="space-y-3">
            {conflicts.map((conflict) => (
                <InlineAlert key={`${conflict.kind}-${String(conflict.port)}`} tone="danger" title="Two things want the same port">
                    {conflict.message} Change one of the numbers, or move one to another process.
                </InlineAlert>
            ))}
            {loud.map((finding) => (
                <InlineAlert key={`${finding.message}`} tone={finding.severity} title={finding.severity === 'danger' ? 'Open wider than it should be' : 'Check this port'}>
                    {finding.message}
                </InlineAlert>
            ))}
            {notes.length > 0 ? (
                <InlineAlert tone="info" title={notes.length === 1 ? 'One note' : `${String(notes.length)} notes`}>
                    <ul className="list-disc space-y-1 pl-4">
                        {notes.map((finding) => (
                            <li key={finding.message}>{finding.message}</li>
                        ))}
                    </ul>
                </InlineAlert>
            ) : null}
        </div>
    )
}

// ── detection ────────────────────────────────────────────────────────────────

type DetectSource = 'dockerfile' | 'compose' | 'procfile' | 'package' | 'image' | 'env'
const DETECT_SOURCES: readonly DetectSource[] = ['dockerfile', 'compose', 'procfile', 'package', 'image', 'env']
const DETECT_OPTIONS = [
    { value: 'dockerfile', label: 'Dockerfile', description: 'Reads the EXPOSE lines.' },
    { value: 'compose', label: 'Compose snippet', description: 'Reads the ports of a compose service.' },
    { value: 'procfile', label: 'Procfile', description: 'Finds the processes; ports come from elsewhere.' },
    { value: 'package', label: 'package.json', description: 'Recognises the framework and the start script.' },
    { value: 'image', label: 'Image', description: 'Looks the image up: postgres, redis, nginx and more.' },
    { value: 'env', label: 'Environment', description: 'Reads PORT and similar variables, one KEY=value per line.' },
] as const
const PLACEHOLDER: Record<DetectSource, string> = {
    dockerfile: 'FROM node:22\nEXPOSE 3000',
    compose: 'ports:\n  - "8080:80"',
    procfile: 'web: node server.js\nworker: node worker.js',
    package: '{ "dependencies": { "next": "16.0.0" }, "scripts": { "start": "next start" } }',
    image: 'postgres:16',
    env: 'PORT=3000',
}

function stringRecord(value: unknown): Record<string, string> | undefined {
    if (value === null || typeof value !== 'object' || Array.isArray(value)) return undefined
    const out: Record<string, string> = {}
    for (const [key, entry] of Object.entries(value)) if (typeof entry === 'string') out[key] = entry
    return out
}

function buildInput(name: string, source: DetectSource, text: string): { input: DetectInput } | { error: string } {
    const body = text.trim()
    if (body === '') return { error: 'Paste something to read first.' }
    switch (source) {
        case 'dockerfile':
            return { input: { name, dockerfile: body } }
        case 'compose':
            return { input: { name, compose: body } }
        case 'procfile':
            return { input: { name, procfile: body } }
        case 'image':
            return { input: { name, image: body } }
        case 'env': {
            const env: Record<string, string> = {}
            for (const line of body.split(/\r?\n/)) {
                const at = line.indexOf('=')
                if (at > 0 && !line.trimStart().startsWith('#')) env[line.slice(0, at).trim()] = line.slice(at + 1).trim()
            }
            return { input: { name, env } }
        }
        case 'package': {
            let parsed: unknown
            try {
                parsed = JSON.parse(body)
            } catch {
                return { error: 'That is not valid JSON. Paste the whole package.json file.' }
            }
            if (parsed === null || typeof parsed !== 'object') return { error: 'Expected a JSON object with dependencies or scripts.' }
            const record = parsed as Record<string, unknown>
            const pkg: NonNullable<DetectInput['packageJson']> = {}
            const dependencies = stringRecord(record.dependencies)
            const devDependencies = stringRecord(record.devDependencies)
            const scripts = stringRecord(record.scripts)
            if (dependencies) pkg.dependencies = dependencies
            if (devDependencies) pkg.devDependencies = devDependencies
            if (scripts) pkg.scripts = scripts
            return { input: { name, packageJson: pkg } }
        }
    }
}

export function DetectPanel({ service, apply }: Pick<PanelProps, 'service' | 'apply'>) {
    const [source, setSource] = useState<DetectSource>('dockerfile')
    const [text, setText] = useState('')
    const [error, setError] = useState<string | null>(null)
    const [result, setResult] = useState<{ ports: DetectedPort[]; processes: DetectedProcess[] } | null>(null)

    const run = () => {
        const built = buildInput(service.name, source, text)
        if ('error' in built) {
            setError(built.error)
            setResult(null)
            return
        }
        setError(null)
        setResult({ ports: detectPorts(built.input), processes: detectProcesses(built.input) })
    }

    const applyResult = useTopologyMutation<{ confirmHigh: boolean }>(apply, {
        label: 'Apply suggestions',
        success: (variables) => (variables.confirmHigh ? 'Suggestions applied, strong ones confirmed' : 'Suggestions applied'),
        change: (state, { confirmHigh }) => {
            if (!result) return state
            const current = state.services.find((entry) => entry.serviceId === service.serviceId)
            const componentId = current?.components[0]?.id
            let next = state
            // New processes first: `applyDetection` attaches ports to the service's first process.
            if (componentId) {
                for (const process of result.processes) {
                    if (current?.processes.some((entry) => entry.name === process.name)) continue
                    next = addProcess(next, service.serviceId, { componentId, name: process.name, type: process.type, command: process.command === '' ? null : process.command, replicas: 1 })
                }
            }
            next = applyDetection(next, service.serviceId, result.ports)
            if (confirmHigh) {
                const numbers = new Set(result.ports.map((port) => port.number))
                const updated = next.services.find((entry) => entry.serviceId === service.serviceId)
                for (const port of updated?.ports ?? []) {
                    if (!port.confirmed && port.confidence >= 0.85 && numbers.has(port.number)) next = confirmPort(next, service.serviceId, port.id)
                }
            }
            return next
        },
        onSuccess: () => {
            setResult(null)
            setText('')
        },
    })

    const portColumns: DataTableColumn<DetectedPort>[] = [
        { id: 'port', header: 'Port', primary: true, cell: (port) => <PortChip port={port} /> },
        { id: 'evidence', header: 'Why we think so', cell: (port) => <span className="text-sm">{port.evidence}</span> },
        { id: 'confidence', header: 'Confidence', cell: (port) => <ConfidenceBar port={{ confidence: port.confidence, confirmed: false, source: port.source }} /> },
    ]
    const processColumns: DataTableColumn<DetectedProcess>[] = [
        { id: 'name', header: 'Process', primary: true, cell: (process) => <span className="font-mono">{process.name}</span> },
        { id: 'command', header: 'Command', hideBelow: 'md', cell: (process) => <span className="font-mono text-sm">{process.command || 'Image default'}</span> },
        { id: 'evidence', header: 'Why we think so', cell: (process) => <span className="text-sm">{process.evidence}</span> },
    ]

    return (
        <Panel
            title="Detect ports"
            description="Paste what you have and the platform proposes ports and processes with its evidence. Nothing changes until you apply."
            actions={<PreviewBadge />}
            padded
        >
            <div className="space-y-4">
                <div className="grid gap-4 sm:grid-cols-[14rem_1fr]">
                    <Field label="Read from">
                        <Select
                            value={source}
                            onValueChange={(next) => {
                                setSource(pick(DETECT_SOURCES, next, 'dockerfile'))
                                setResult(null)
                                setError(null)
                            }}
                            options={DETECT_OPTIONS}
                        />
                    </Field>
                    <Field label="Content" hint={source === 'image' ? 'One image reference, like redis:7.' : 'Paste the file or the part of it that matters.'}>
                        {source === 'image' ? (
                            <TextInput mono value={text} placeholder={PLACEHOLDER[source]} onChange={(event) => { setText(event.target.value) }} autoComplete="off" />
                        ) : (
                            <Textarea mono rows={5} value={text} placeholder={PLACEHOLDER[source]} onChange={(event) => { setText(event.target.value) }} />
                        )}
                    </Field>
                </div>
                {error ? <InlineAlert tone="warn">{error}</InlineAlert> : null}
                <div>
                    <Button variant="primary" onClick={run}>Detect ports</Button>
                </div>
                {result ? (
                    <div className="space-y-4">
                        <DataTable
                            caption="Ports found"
                            rows={result.ports}
                            getRowId={(port) => `${String(port.number)}/${port.protocol}`}
                            columns={portColumns}
                            maxHeight="none"
                            empty={<EmptyState title="No port found in that" hint="Try another source, such as the image name or the Dockerfile, or add the port by hand." />}
                        />
                        <DataTable
                            caption="Processes found"
                            rows={result.processes}
                            getRowId={(process) => process.name}
                            columns={processColumns}
                            maxHeight="none"
                        />
                        <p className="text-muted-foreground text-sm">
                            Applying replaces the ports that are not confirmed with these and adds the processes that are new. Confirmed ports stay as they are.
                        </p>
                        <div className="flex flex-wrap gap-2">
                            <Button variant="primary" loading={applyResult.pending} disabled={result.ports.length === 0 && result.processes.length === 0} onClick={() => { applyResult.mutate({ confirmHigh: false }) }}>
                                Apply suggestions
                            </Button>
                            <Button loading={applyResult.pending} disabled={result.ports.length === 0} onClick={() => { applyResult.mutate({ confirmHigh: true }) }}>
                                Apply and confirm above 85%
                            </Button>
                        </div>
                    </div>
                ) : null}
            </div>
        </Panel>
    )
}

// ── who can reach this service ───────────────────────────────────────────────

export function ReachPanel({ service, state }: Pick<PanelProps, 'service' | 'state'>) {
    const rows = useMemo(
        () => reachabilityMatrix(state.services, state.network, state.bindings).filter((row) => row.provider === service.serviceId),
        [state.services, state.network, state.bindings, service.serviceId]
    )
    const nameOf = (id: string) => state.services.find((entry) => entry.serviceId === id)?.name ?? id
    const columns: DataTableColumn<(typeof rows)[number]>[] = [
        { id: 'consumer', header: 'Service', primary: true, cell: (row) => nameOf(row.consumer) },
        { id: 'port', header: 'Port', cell: (row) => <PortChip port={row.port} /> },
        {
            id: 'verdict',
            header: 'Can connect',
            cell: (row) => (row.verdict.allowed ? <StatusMark tone="live" word="Can connect" /> : <StatusMark tone="fault" word="Blocked" />),
        },
        { id: 'why', header: 'Why', hideBelow: 'md', cell: (row) => <span className="text-sm">{row.verdict.by}</span> },
    ]
    return (
        <Panel title="Who can reach this service" meta={String(rows.length)} description="Every other service of the project, against each port this service opens." actions={<PreviewBadge />}>
            <DataTable
                caption="Services that can or cannot reach this one"
                rows={rows}
                getRowId={(row) => `${row.consumer}:${row.port.id}`}
                columns={columns}
                maxHeight="none"
                empty={<EmptyState title="Nothing to reach yet" hint="Add a port to this service, or add other services to the project, to see who can connect." />}
            />
        </Panel>
    )
}

// ── what this service connects to ────────────────────────────────────────────

type BindingValues = { providerId: string; portId: string; alias: string; envVar: string; scope: string; granted: string; consumerEnvId: string; providerEnvId: string }

const slugOf = (text: string) => text.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')

function BindingSheet({ service, state, apply, editing, onClose }: PanelProps & { editing: Binding | null; onClose: () => void }) {
    const providers = state.services.filter((entry) => entry.serviceId !== service.serviceId && entry.ports.length > 0)
    const firstProvider = providers[0]
    const [aliasTouched, setAliasTouched] = useState(editing !== null)
    const [envTouched, setEnvTouched] = useState(editing !== null)

    const form = useFormState<BindingValues>({
        initial: {
            providerId: editing?.providerId ?? firstProvider?.serviceId ?? '',
            portId: editing?.providerPortId ?? firstProvider?.ports[0]?.id ?? '',
            alias: editing?.alias ?? (firstProvider ? slugOf(firstProvider.name) : ''),
            envVar: editing ? (editing.envVar ?? '') : firstProvider?.ports[0] ? suggestEnvVar(firstProvider, firstProvider.ports[0]) : '',
            scope: editing?.scope ?? 'project',
            granted: editing?.grantedProjects.join(', ') ?? '',
            consumerEnvId: editing?.consumerEnvId ?? '',
            providerEnvId: editing?.providerEnvId ?? '',
        },
        rules: {
            alias: [(value: string) => validateAlias(value) ?? undefined],
            envVar: [rules.envKey()],
        },
    })
    const provider = providers.find((entry) => entry.serviceId === form.values.providerId)
    const port = provider?.ports.find((entry) => entry.id === form.values.portId)
    const scope = pick(['project', 'global'] as const, form.values.scope, 'project')

    const choose = (providerId: string, portId: string | null) => {
        const next = providers.find((entry) => entry.serviceId === providerId)
        const nextPort = next?.ports.find((entry) => entry.id === portId) ?? next?.ports[0]
        if (!next || !nextPort) return
        form.setValues({
            providerId,
            portId: nextPort.id,
            ...(aliasTouched ? {} : { alias: slugOf(next.name) }),
            ...(envTouched ? {} : { envVar: suggestEnvVar(next, nextPort) }),
        })
    }

    const save = useTopologyMutation<BindingValues>(apply, {
        label: editing ? 'Save binding' : 'Add binding',
        success: editing ? 'Binding saved' : 'Binding added',
        change: (current, values) => {
            const fields = {
                providerId: values.providerId,
                providerPortId: values.portId,
                alias: values.alias.trim(),
                envVar: values.envVar.trim() === '' ? null : values.envVar.trim(),
                scope: pick(['project', 'global'] as const, values.scope, 'project'),
                grantedProjects: values.granted.split(',').map((entry) => entry.trim()).filter((entry) => entry !== ''),
                consumerEnvId: values.consumerEnvId.trim() === '' ? null : values.consumerEnvId.trim(),
                providerEnvId: values.providerEnvId.trim() === '' ? null : values.providerEnvId.trim(),
            }
            return editing ? updateBinding(current, editing.id, fields) : addBinding(current, { ...fields, consumerId: service.serviceId })
        },
        onSuccess: onClose,
    })

    return (
        <FormSheet
            open
            onOpenChange={(next) => {
                if (!next) onClose()
            }}
            title={editing ? 'Edit binding' : 'Connect to a service'}
            description="A binding gives this service a stable name for another service's port, and the variable that holds its address."
            submitLabel={editing ? 'Save binding' : 'Add binding'}
            pending={save.pending}
            submitDisabled={!provider || !port}
            size="lg"
            onSubmit={form.submit((values) => {
                save.mutate(values)
            })}
        >
            {providers.length === 0 ? (
                <EmptyState title="No other service has a port yet" hint="Add a port to another service of this project, then connect to it here." />
            ) : (
                <div className="space-y-4">
                    <Field label="Service to connect to">
                        <Select
                            value={form.values.providerId}
                            onValueChange={(next) => { choose(next, null) }}
                            options={providers.map((entry) => ({ value: entry.serviceId, label: entry.name }))}
                        />
                    </Field>
                    <Field label="Port">
                        <Select
                            value={form.values.portId}
                            onValueChange={(next) => { choose(form.values.providerId, next) }}
                            options={(provider?.ports ?? []).map((entry) => ({ value: entry.id, label: `${entry.name} ${String(entry.number)}`, description: `${entry.protocol}, reaches ${entry.exposure}` }))}
                        />
                    </Field>
                    <Field label="Name to use" hint="The DNS name this service connects with, like db or redis." error={form.error('alias')} required>
                        <TextInput
                            mono
                            autoComplete="off"
                            name="alias"
                            value={form.values.alias}
                            onChange={(event) => {
                                setAliasTouched(true)
                                form.set('alias', event.target.value)
                            }}
                            onBlur={() => { form.set('alias', form.values.alias.trim()) }}
                        />
                    </Field>
                    <Field label="Environment variable" hint="Injected into this service with the connection URL. Leave empty to inject nothing." error={form.error('envVar')} optional>
                        <TextInput
                            mono
                            autoComplete="off"
                            name="envVar"
                            value={form.values.envVar}
                            onChange={(event) => {
                                setEnvTouched(true)
                                form.set('envVar', event.target.value)
                            }}
                        />
                    </Field>
                    {port ? (
                        <p className="text-muted-foreground text-sm">
                            Connection URL <span className="text-foreground font-mono">{connectionUrl(form.values.alias.trim() || 'name', port)}</span>
                        </p>
                    ) : null}
                    <Field label="Who can use it" hint={scope === 'project' ? 'Only services of this project.' : 'Services of other projects too, once you list them below.'}>
                        <Select
                            value={scope}
                            onValueChange={(next) => { form.set('scope', next) }}
                            options={[
                                { value: 'project', label: 'This project', description: 'Stays inside the project.' },
                                { value: 'global', label: 'Other projects', description: 'Visible to the projects you grant.' },
                            ]}
                        />
                    </Field>
                    {scope === 'global' ? (
                        <Field label="Projects granted" hint="Project ids separated by commas, or * for every project." optional>
                            <TextInput {...form.bind('granted')} mono autoComplete="off" />
                        </Field>
                    ) : null}
                    <div className="grid gap-4 sm:grid-cols-2">
                        <Field label="Applies in environment" hint="Empty means every environment of this service." optional>
                            <TextInput {...form.bind('consumerEnvId')} mono autoComplete="off" />
                        </Field>
                        <Field label="Answered by environment" hint="Empty means the same environment as this service." optional>
                            <TextInput {...form.bind('providerEnvId')} mono autoComplete="off" />
                        </Field>
                    </div>
                </div>
            )}
        </FormSheet>
    )
}

export function BindingsPanel({ service, state, apply }: PanelProps) {
    const [sheet, setSheet] = useState<{ editing: Binding | null } | null>(null)
    const [removing, setRemoving] = useState<Binding | null>(null)
    const remove = useTopologyMutation<string>(apply, {
        label: 'Remove binding',
        success: 'Binding removed',
        change: (current, bindingId) => removeBinding(current, bindingId),
    })
    const rows = state.bindings.filter((binding) => binding.consumerId === service.serviceId)
    const lookup = (binding: Binding): { provider: ServiceTopology | undefined; port: PortDecl | undefined } => {
        const provider = state.services.find((entry) => entry.serviceId === binding.providerId)
        return { provider, port: provider?.ports.find((entry) => entry.id === binding.providerPortId) }
    }
    const columns: DataTableColumn<Binding>[] = [
        {
            id: 'provider',
            header: 'Connects to',
            primary: true,
            cell: (binding) => {
                const { provider } = lookup(binding)
                return provider ? (
                    <AppLink href={`/services/${provider.serviceId}/ports`} className="hover:underline">
                        {provider.name}
                    </AppLink>
                ) : (
                    <span className="text-muted-foreground">A service that no longer exists</span>
                )
            },
        },
        { id: 'port', header: 'Port', hideBelow: 'sm', cell: (binding) => { const { port } = lookup(binding); return port ? <PortChip port={port} /> : '—' } },
        { id: 'alias', header: 'Name', cell: (binding) => <span className="font-mono text-sm">{binding.alias}</span> },
        { id: 'env', header: 'Variable', hideBelow: 'md', cell: (binding) => (binding.envVar ? <span className="font-mono text-sm">{binding.envVar}</span> : <span className="text-muted-foreground">None</span>) },
        {
            id: 'url',
            header: 'Connection URL',
            hideBelow: 'lg',
            cell: (binding) => {
                const { port } = lookup(binding)
                if (!port) return '—'
                const url = connectionUrl(binding.alias, port)
                return (
                    <span className="inline-flex items-center gap-1">
                        <span className="font-mono text-sm">{url}</span>
                        <CopyButton value={url} label="Copy the connection URL" />
                    </span>
                )
            },
        },
        {
            id: 'scope',
            header: 'Scope',
            hideBelow: 'lg',
            cell: (binding) => (
                <span className="text-sm">
                    {binding.scope === 'project' ? 'This project' : 'Other projects'}
                    {binding.consumerEnvId || binding.providerEnvId ? (
                        <span className="text-muted-foreground"> · {binding.consumerEnvId ?? 'all'} to {binding.providerEnvId ?? 'same'}</span>
                    ) : null}
                </span>
            ),
        },
    ]
    return (
        <Panel
            title="What this service connects to"
            meta={String(rows.length)}
            actions={
                <div className="flex items-center gap-2">
                    <PreviewBadge />
                    <Button onClick={() => { setSheet({ editing: null }) }}>Add binding</Button>
                </div>
            }
        >
            <DataTable
                caption="Bindings of this service"
                rows={rows}
                getRowId={(binding) => binding.id}
                columns={columns}
                maxHeight="none"
                empty={<EmptyState title="Connected to nothing" hint="A binding gives this service a name and a variable for another service's port, like DATABASE_URL for the database." />}
                rowActions={(binding) => [
                    { label: 'Edit binding', onSelect: () => { setSheet({ editing: binding }) } },
                    { label: 'Remove binding', tone: 'danger', separatorBefore: true, onSelect: () => { setRemoving(binding) } },
                ]}
                rowActionsLabel={(binding) => `Actions for binding ${binding.alias}`}
            />
            {sheet ? <BindingSheet service={service} state={state} apply={apply} editing={sheet.editing} onClose={() => { setSheet(null) }} /> : null}
            <ConfirmDialog
                open={removing !== null}
                onOpenChange={(open) => { if (!open) setRemoving(null) }}
                title={`Remove binding ${removing?.alias ?? ''}?`}
                consequence="This service stops getting the name and the variable. Whether it can still reach the port depends on the project network."
                confirmLabel="Remove binding"
                destructive
                onConfirm={() => (removing ? remove.mutateAsync(removing.id) : undefined)}
            />
        </Panel>
    )
}
