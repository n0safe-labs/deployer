'use client'

import { Check } from 'lucide-react'
import { useMemo, useState } from 'react'

import { AppLink } from '@/lib/app-link'
import { PreviewNote } from '@/mocks/preview-note'

import {
    Button,
    cn,
    DataTable,
    EmptyState,
    Field,
    FileDrop,
    InlineAlert,
    Panel,
    RadioGroup,
    Select,
    Textarea,
    TextInput,
    type DataTableColumn,
} from '@deployer/ui/dashboard'

import { parseCompose, planSplit, splitComponents, type PlannedBinding, type PlannedComponent, type PlannedPort, type SplitMode, type SplitPlan } from '../compose'
import { parseProcfile } from '../detect'
import { useApplySplitPlan, type CreatedLocalService } from '../hooks'
import { useProjectTopology } from '../store'
import { PrimitiveBadge, PortChip } from './atoms'
import { EXPOSURE_HELP, EXPOSURE_OPTIONS, pick } from './shared'
import { EXPOSURES, type Exposure } from '../types'

const SAMPLE = `# A typical stack: a web app, its worker, a database and a cache.
services:
  web:
    build: ./web
    ports:
      - "80:3000"
    environment:
      DATABASE_URL: postgres://db:5432/app
      REDIS_URL: redis://cache:6379
    depends_on:
      - db
      - cache
  worker:
    build: ./web
    command: ["node", "worker.js"]
    environment:
      - DATABASE_URL=postgres://db:5432/app
    depends_on:
      - db
  db:
    image: postgres:16
    volumes:
      - pgdata:/var/lib/postgresql/data
  cache:
    image: redis:7
    ports: ["6379:6379"]
  debug:
    image: busybox
    profiles: ["debug"]
volumes:
  pgdata:
`

const STEPS = ['Compose file', 'Shape', 'Review the plan', 'Apply'] as const
type Shape = 'split' | 'group' | 'single'
const SHAPES: readonly Shape[] = ['split', 'group', 'single']
const SHAPE_OPTIONS = [
    { value: 'split', label: 'Split into one service per compose service', description: 'The default, and how most teams run a stack: each part has its own copies, routes and releases.' },
    { value: 'group', label: 'Group into composite services', description: 'Several compose services become components of one service, deployed and named together.' },
    { value: 'single', label: 'Keep as one service', description: 'The whole file is a single service made of one component per compose service.' },
] as const

type SplitChoice = { by: 'none' | 'port' | 'process'; procfile: string }
const NAME_RULE = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/

function Stepper({ step }: { step: number }) {
    return (
        <ol aria-label="Import steps" className="flex flex-wrap gap-x-6 gap-y-2">
            {STEPS.map((label, index) => {
                const number = index + 1
                const done = number < step
                const current = number === step
                return (
                    <li key={label} aria-current={current ? 'step' : undefined} className="flex items-center gap-2 text-sm">
                        <span
                            className={cn(
                                'inline-flex size-6 items-center justify-center rounded-full border text-xs font-medium',
                                done ? 'bg-primary text-primary-foreground border-primary' : current ? 'border-foreground text-foreground' : 'border-border text-muted-foreground'
                            )}
                        >
                            {done ? <Check aria-hidden className="size-3.5" /> : number}
                        </span>
                        <span className={current ? 'font-medium' : 'text-muted-foreground'}>
                            <span className="sr-only">{done ? 'Done: ' : current ? 'Current: ' : 'Next: '}</span>
                            {label}
                        </span>
                    </li>
                )
            })}
        </ol>
    )
}

export function ImportWizard({ projectId }: { projectId: string }) {
    const topology = useProjectTopology(projectId)
    const [step, setStep] = useState(1)
    const [text, setText] = useState('')
    const [fileName, setFileName] = useState('compose.yaml')
    const [shape, setShape] = useState<Shape>('split')
    const [groups, setGroups] = useState<Record<string, string>>({})
    const [singleName, setSingleName] = useState('stack')
    const [exposures, setExposures] = useState<Record<string, Exposure>>({})
    const [splits, setSplits] = useState<Record<string, SplitChoice>>({})
    const [created, setCreated] = useState<CreatedLocalService[] | null>(null)

    const parsed = useMemo(() => (text.trim() === '' ? null : parseCompose(text)), [text])
    const active = useMemo(() => (parsed ? parsed.services.filter((service) => service.profiles.length === 0) : []), [parsed])
    const singleValid = NAME_RULE.test(singleName)

    const mode: SplitMode = shape === 'group' ? { type: 'group', groups } : shape === 'single' ? { type: 'single', name: singleName } : { type: 'split' }
    const basePlan = useMemo<SplitPlan | null>(() => (parsed && parsed.services.length > 0 ? planSplit(parsed, mode) : null), [parsed, shape, groups, singleName]) // eslint-disable-line react-hooks/exhaustive-deps

    /** One planned component after the operator's choice to split it further. */
    const partsOf = (serviceName: string, component: PlannedComponent): PlannedComponent[] => {
        const choice = splits[`${serviceName}::${component.name}`]
        if (choice?.by === 'port') return splitComponents(component, 'port')
        if (choice?.by === 'process') {
            const processes = parseProcfile(choice.procfile).map((process) => ({ name: process.name, command: process.command }))
            return splitComponents(component, { processes })
        }
        return [component]
    }
    const withExposure = (serviceName: string, part: PlannedComponent): PlannedComponent => ({
        ...part,
        ports: part.ports.map((port) => {
            const chosen = exposures[`${serviceName}::${part.name}::${String(port.number)}`]
            return chosen ? { ...port, exposure: chosen } : port
        }),
    })
    const finalPlan = useMemo<SplitPlan | null>(
        () =>
            basePlan && {
                ...basePlan,
                services: basePlan.services.map((service) => ({
                    ...service,
                    components: service.components.flatMap((component) => partsOf(service.name, component).map((part) => withExposure(service.name, part))),
                })),
            },
        [basePlan, splits, exposures] // eslint-disable-line react-hooks/exhaustive-deps
    )

    const apply = useApplySplitPlan(projectId, (result) => {
        setCreated(result)
    })

    const reset = () => {
        setStep(1)
        setText('')
        setGroups({})
        setExposures({})
        setSplits({})
        setCreated(null)
    }

    const readFile = (files: File[]) => {
        const file = files[0]
        if (!file) return
        void file.text().then((content) => {
            setText(content)
            setFileName(file.name)
            const base = file.name.replace(/\.[^.]+$/, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')
            if (NAME_RULE.test(base) && base !== 'docker-compose' && base !== 'compose') setSingleName(base)
        })
    }

    const existing = new Set(topology.state.services.map((service) => service.name))
    const clashes = finalPlan ? finalPlan.services.filter((service) => existing.has(service.name)).map((service) => service.name) : []

    // ── done ────────────────────────────────────────────────────────────────
    if (created) {
        return (
            <Panel title="Import finished" meta={`${String(created.length)} ${created.length === 1 ? 'service' : 'services'}`} padded>
                <div className="space-y-4">
                    <PreviewNote what="These services">
                        <p>They exist in this browser tab only: nothing was deployed, and a reload clears them.</p>
                    </PreviewNote>
                    <ul className="border-border divide-border divide-y rounded-lg border">
                        {created.map((service) => (
                            <li key={service.id} className="flex flex-wrap items-center justify-between gap-2 px-4 py-3">
                                <span className="font-medium">{service.name}</span>
                                <span className="flex flex-wrap gap-2">
                                    <Button size="sm" asChild>
                                        <AppLink href={`/groups/services/${service.id}/ports`}>Ports</AppLink>
                                    </Button>
                                    <Button size="sm" asChild>
                                        <AppLink href={`/groups/services/${service.id}/components`}>Components</AppLink>
                                    </Button>
                                </span>
                            </li>
                        ))}
                    </ul>
                    <div className="flex flex-wrap gap-2">
                        <Button variant="primary" asChild>
                            <AppLink href={`/groups`}>Back to the project</AppLink>
                        </Button>
                        <Button onClick={reset}>Import another file</Button>
                    </div>
                </div>
            </Panel>
        )
    }

    // ── steps ───────────────────────────────────────────────────────────────
    const canNext = step === 1 ? basePlan !== null && active.length > 0 : step === 2 ? shape !== 'single' || singleValid : true

    const bindingColumns: DataTableColumn<PlannedBinding>[] = [
        { id: 'consumer', header: 'Service', primary: true, cell: (binding) => binding.consumer },
        { id: 'provider', header: 'Connects to', cell: (binding) => binding.provider },
        { id: 'alias', header: 'Name', hideBelow: 'sm', cell: (binding) => <span className="font-mono text-sm">{binding.alias}</span> },
        { id: 'env', header: 'Variable', hideBelow: 'md', cell: (binding) => (binding.envVar ? <span className="font-mono text-sm">{binding.envVar}</span> : <span className="text-muted-foreground">None</span>) },
        { id: 'why', header: 'Why', hideBelow: 'lg', cell: (binding) => <span className="text-sm">{binding.why}</span> },
    ]

    return (
        <Panel title="Import a compose file" description="Turn a docker-compose file into services, components, ports and bindings." padded>
            <div className="space-y-6">
                <PreviewNote what="The services this wizard creates" />
                <Stepper step={step} />

                {step === 1 ? (
                    <div className="space-y-4">
                        <FileDrop onFiles={readFile} accept=".yml,.yaml,text/yaml" label="Choose a compose file or drop it here" hint="docker-compose.yml or compose.yaml. It is read in your browser." />
                        <Field label="Compose file" hint="Or paste it here. Errors appear with their line number as you type." group={false}>
                            <Textarea mono rows={14} value={text} placeholder={'services:\n  web:\n    image: nginx'} onChange={(event) => { setText(event.target.value) }} spellCheck={false} />
                        </Field>
                        <div>
                            <Button
                                onClick={() => {
                                    setText(SAMPLE)
                                    setFileName('compose.yaml')
                                }}
                            >
                                Use a sample file
                            </Button>
                        </div>
                        {parsed && parsed.errors.length > 0 ? (
                            <InlineAlert tone={parsed.services.length === 0 ? 'danger' : 'warn'} title={parsed.services.length === 0 ? 'The file could not be read' : 'The file has problems, but can still be imported'}>
                                <ul className="list-disc space-y-1 pl-4">
                                    {parsed.errors.map((error) => (
                                        <li key={error}>{error}</li>
                                    ))}
                                </ul>
                            </InlineAlert>
                        ) : null}
                        {parsed && parsed.services.length > 0 ? (
                            <p className="text-muted-foreground text-sm">
                                Found {parsed.services.length} compose {parsed.services.length === 1 ? 'service' : 'services'}: <span className="font-mono">{parsed.services.map((service) => service.name).join(', ')}</span>.
                            </p>
                        ) : null}
                    </div>
                ) : null}

                {step === 2 ? (
                    <div className="space-y-4">
                        <Field label="How should it be shaped?" group>
                            <RadioGroup variant="cards" aria-label="Shape of the import" value={shape} onValueChange={(next) => { setShape(pick(SHAPES, next, 'split')) }} options={SHAPE_OPTIONS} />
                        </Field>
                        {shape === 'group' ? (
                            <fieldset className="space-y-2">
                                <legend className="text-sm font-medium">Which service does each one join?</legend>
                                <p className="text-muted-foreground text-sm">Pick the same name for services that should deploy together. A service that picks its own name stays alone.</p>
                                {active.map((service) => (
                                    <div key={service.name} className="grid items-center gap-2 sm:grid-cols-[12rem_1fr]">
                                        <span className="font-mono text-sm">{service.name}</span>
                                        <Select
                                            aria-label={`Group for ${service.name}`}
                                            value={groups[service.name] ?? service.name}
                                            onValueChange={(next) => { setGroups((current) => ({ ...current, [service.name]: next })) }}
                                            options={active.map((other) => ({ value: other.name, label: other.name === service.name ? `${other.name} (its own service)` : `Join ${other.name}` }))}
                                        />
                                    </div>
                                ))}
                            </fieldset>
                        ) : null}
                        {shape === 'single' ? (
                            <Field label="Name of the service" hint="Lowercase letters, numbers and dashes. It becomes the internal address." error={singleValid ? undefined : 'Use lowercase letters, numbers and dashes'} required>
                                <TextInput mono value={singleName} autoComplete="off" onChange={(event) => { setSingleName(event.target.value.trim()) }} />
                            </Field>
                        ) : null}
                    </div>
                ) : null}

                {step === 3 ? (
                    basePlan && finalPlan ? (
                        <div className="space-y-6">
                            {basePlan.warnings.length > 0 ? (
                                <InlineAlert tone="warn" title="Check before applying">
                                    <ul className="list-disc space-y-1 pl-4">
                                        {basePlan.warnings.map((warning) => (
                                            <li key={warning}>{warning}</li>
                                        ))}
                                    </ul>
                                </InlineAlert>
                            ) : null}
                            {clashes.length > 0 ? (
                                <InlineAlert tone="warn" title="A name is already taken">
                                    This project already has {clashes.join(', ')}. The imported service will sit beside it with the same name; rename one of them afterwards, or change the grouping.
                                </InlineAlert>
                            ) : null}
                            {basePlan.services.map((service) => (
                                <section key={service.name} aria-label={`Service ${service.name}`} className="border-border rounded-lg border">
                                    <header className="border-border flex flex-wrap items-center justify-between gap-2 border-b px-4 py-3">
                                        <h3 className="font-display text-lg font-semibold">{service.name}</h3>
                                        <span className="text-muted-foreground text-sm">{service.components.length === 1 ? 'One component' : `${String(service.components.length)} components`}</span>
                                    </header>
                                    <div className="divide-border divide-y">
                                        {service.components.map((component) => {
                                            const key = `${service.name}::${component.name}`
                                            const choice = splits[key] ?? { by: 'none' as const, procfile: '' }
                                            const parts = partsOf(service.name, component).map((part) => withExposure(service.name, part))
                                            return (
                                                <div key={key} className="space-y-3 px-4 py-3">
                                                    <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                                                        <span className="font-mono text-sm font-medium">{component.name}</span>
                                                        <PrimitiveBadge primitive={component.primitive} />
                                                        <span className="text-muted-foreground text-sm">{component.image ?? (component.build ? `built from ${component.build}` : 'built from source')}</span>
                                                    </div>
                                                    <div className="grid gap-3 sm:grid-cols-[16rem_1fr]">
                                                        <Field label="Split this component">
                                                            <Select
                                                                value={choice.by}
                                                                onValueChange={(next) => {
                                                                    setSplits((current) => ({ ...current, [key]: { by: pick(['none', 'port', 'process'] as const, next, 'none'), procfile: choice.procfile } }))
                                                                }}
                                                                options={[
                                                                    { value: 'none', label: 'Keep as one component' },
                                                                    { value: 'port', label: 'One component per port', description: 'For an app that serves several protocols.', disabled: component.ports.length < 2 },
                                                                    { value: 'process', label: 'One component per process', description: 'Several commands from one image.' },
                                                                ]}
                                                            />
                                                        </Field>
                                                        {choice.by === 'process' ? (
                                                            <Field label="Processes" hint="One per line, as name: command. Two or more are needed to split.">
                                                                <Textarea
                                                                    mono
                                                                    rows={3}
                                                                    value={choice.procfile}
                                                                    placeholder={'web: node server.js\nworker: node worker.js'}
                                                                    onChange={(event) => {
                                                                        setSplits((current) => ({ ...current, [key]: { by: 'process', procfile: event.target.value } }))
                                                                    }}
                                                                    spellCheck={false}
                                                                />
                                                            </Field>
                                                        ) : null}
                                                    </div>
                                                    {parts.map((part) => (
                                                        <div key={part.name} className="space-y-2">
                                                            {parts.length > 1 ? (
                                                                <p className="text-sm">
                                                                    <span className="font-mono font-medium">{part.name}</span>
                                                                    <span className="text-muted-foreground"> · {part.replicas} {part.replicas === 1 ? 'copy' : 'copies'}{part.command ? ` · ${part.command}` : ''}</span>
                                                                </p>
                                                            ) : (
                                                                <p className="text-muted-foreground text-sm">
                                                                    {part.replicas} {part.replicas === 1 ? 'copy' : 'copies'}
                                                                    {part.stateful ? ', keeps its data on a volume' : ''}
                                                                    {part.command ? ` · runs ${part.command}` : ''}
                                                                </p>
                                                            )}
                                                            {part.ports.length === 0 ? <p className="text-muted-foreground text-sm">Opens no port.</p> : null}
                                                            {part.ports.map((port) => (
                                                                <PortPlanRow
                                                                    key={port.number}
                                                                    port={port}
                                                                    onChange={(exposure) => {
                                                                        setExposures((current) => ({ ...current, [`${service.name}::${part.name}::${String(port.number)}`]: exposure }))
                                                                    }}
                                                                />
                                                            ))}
                                                        </div>
                                                    ))}
                                                </div>
                                            )
                                        })}
                                    </div>
                                </section>
                            ))}
                            <DataTable
                                caption="Connections found between the services"
                                rows={basePlan.bindings}
                                getRowId={(binding) => `${binding.consumer}>${binding.provider}`}
                                columns={bindingColumns}
                                maxHeight="none"
                                empty={<EmptyState title="No connection found" hint="Nothing in depends_on or the environment names another service. Add bindings from a service's ports tab later." />}
                            />
                        </div>
                    ) : (
                        <EmptyState title="Nothing to review" hint="Go back and add a compose file with at least one service." />
                    )
                ) : null}

                {step === 4 ? (
                    <div className="space-y-4">
                        {finalPlan ? (
                            <>
                                <p className="text-sm">
                                    This creates {finalPlan.services.length} {finalPlan.services.length === 1 ? 'service' : 'services'} with{' '}
                                    {finalPlan.services.reduce((total, service) => total + service.components.length, 0)} components,{' '}
                                    {finalPlan.services.reduce((total, service) => total + service.components.reduce((sum, component) => sum + component.ports.length, 0), 0)} ports and {finalPlan.bindings.length}{' '}
                                    {finalPlan.bindings.length === 1 ? 'binding' : 'bindings'} in the project.
                                </p>
                                <ul className="text-sm">
                                    {finalPlan.services.map((service) => (
                                        <li key={service.name} className="flex flex-wrap gap-2 py-1">
                                            <span className="font-mono font-medium">{service.name}</span>
                                            <span className="text-muted-foreground">{service.components.map((component) => component.name).join(', ')}</span>
                                        </li>
                                    ))}
                                </ul>
                                <p className="text-muted-foreground text-sm">Nothing is deployed. The services appear in the project's topology so you can adjust their ports and placement first.</p>
                                <Button
                                    variant="primary"
                                    loading={apply.pending}
                                    onClick={() => {
                                        apply.mutate({ plan: finalPlan, composeName: fileName })
                                    }}
                                >
                                    Create {finalPlan.services.length} {finalPlan.services.length === 1 ? 'service' : 'services'}
                                </Button>
                            </>
                        ) : (
                            <EmptyState title="Nothing to apply" hint="Go back and add a compose file." />
                        )}
                    </div>
                ) : null}

                <div className="border-border flex flex-wrap items-center justify-between gap-2 border-t pt-4">
                    <Button
                        disabled={step === 1 || apply.pending}
                        onClick={() => {
                            setStep((current) => Math.max(1, current - 1))
                        }}
                    >
                        Back
                    </Button>
                    {step < 4 ? (
                        <Button
                            variant="primary"
                            disabled={!canNext}
                            onClick={() => {
                                setStep((current) => current + 1)
                            }}
                        >
                            {step === 1 ? 'Choose the shape' : step === 2 ? 'Review the plan' : 'Continue to apply'}
                        </Button>
                    ) : null}
                </div>
            </div>
        </Panel>
    )
}

function PortPlanRow({ port, onChange }: { port: PlannedPort; onChange: (exposure: Exposure) => void }) {
    return (
        <div className="grid items-start gap-2 sm:grid-cols-[10rem_14rem_1fr]">
            <div className="flex flex-wrap items-center gap-2">
                <PortChip port={port} />
            </div>
            <Select
                aria-label={`Who can reach ${port.name} ${String(port.number)}`}
                value={port.exposure}
                onValueChange={(next) => { onChange(pick<Exposure>(EXPOSURES, next, port.exposure)) }}
                options={EXPOSURE_OPTIONS}
            />
            <p className="text-muted-foreground text-sm">
                {port.why} {EXPOSURE_HELP[port.exposure]}
                {port.publishedAs !== null ? ` Published on node port ${String(port.publishedAs)} in the file.` : ''}
            </p>
        </div>
    )
}
