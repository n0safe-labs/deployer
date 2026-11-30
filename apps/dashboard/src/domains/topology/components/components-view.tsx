'use client'

import { useRouter } from 'next/navigation'
import { useState } from 'react'

import { ChangeRunnerSheet } from '@/domains/source/components/change-runner-sheet'
import { ChangeSourceSheet } from '@/domains/source/components/change-source-sheet'
import { describeSource, needsBuild, sourceFromImage } from '@/domains/source/model'
import { describeRunner } from '@/domains/source/runner'
import { AppLink } from '@/lib/app-link'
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
    TextInput,
    useFormState,
    type DataTableColumn,
} from '@deployer/ui/dashboard'

import { newDraft } from '../create-draft'
import { useTopologyMutation, type ApplyTopology } from '../hooks'
import { DEFAULT_PLACEMENT, DEFAULT_ROLLOUT } from '../seed'
import { addComponent, applySplitPlan, removeComponent, removeService } from '../state'
import { isLocalService } from '../store'
import { primitiveInfo, PRIMITIVES, type ComponentDecl, type Primitive, type PrimitiveInfo, type ServiceTopology } from '../types'
import { PrimitiveBadge } from './atoms'
import { ComponentSettingsSheet, placementSummary } from './component-settings'
import { defaultsLine, PRIMITIVE_VALUES, PrimitivePicker } from './primitive-picker'
import { pick, wholeNumber, wholeNumberRule } from './shared'
import { planFromService } from './split-service'

// ── add a component ──────────────────────────────────────────────────────────

type AddValues = { primitive: string; name: string; image: string; replicas: string }

function AddComponentSheet({ service, apply, onClose }: { service: ServiceTopology; apply: ApplyTopology; onClose: () => void }) {
    const [replicasTouched, setReplicasTouched] = useState(false)
    const first = PRIMITIVES[0] as PrimitiveInfo
    const form = useFormState<AddValues>({
        initial: { primitive: first.value, name: '', image: '', replicas: String(first.defaultReplicas) },
        rules: {
            name: [
                rules.required('Enter a name, like worker or cache'),
                rules.slug('Use lowercase letters, numbers and dashes'),
                (value: string) => (service.components.some((component) => component.name === value.trim()) ? 'A component with this name exists. Pick another' : undefined),
            ],
            image: [rules.imageRef()],
            replicas: [wholeNumberRule('Enter a whole number, 0 or more')],
        },
    })
    const primitive = pick<Primitive>(PRIMITIVE_VALUES, form.values.primitive, 'webapp')
    const info = primitiveInfo(primitive)

    const save = useTopologyMutation<AddValues>(apply, {
        label: 'Add component',
        success: (values) => `Component ${values.name.trim()} added`,
        change: (state, values) => {
            const chosen = primitiveInfo(pick<Primitive>(PRIMITIVE_VALUES, values.primitive, 'webapp'))
            const replicas = wholeNumber(values.replicas) ?? chosen.defaultReplicas
            // A new component starts complete: the provider, builder and runner of its kind, or the image typed here.
            const defaults = newDraft(chosen.value, values.name.trim(), true)
            const source = values.image.trim() === '' ? defaults.source : sourceFromImage(values.image.trim())
            return addComponent(state, service.serviceId, {
                name: values.name.trim(),
                primitive: chosen.value,
                image: values.image.trim() === '' ? null : values.image.trim(),
                source,
                build: needsBuild(source) ? defaults.build : null,
                runner: defaults.runner,
                placement: { ...DEFAULT_PLACEMENT, mode: chosen.stateful ? 'stateful' : 'replicated', replicas, minAvailable: replicas > 1 ? 1 : 0, priority: chosen.stateful ? 'high' : 'normal' },
                rollout: { ...DEFAULT_ROLLOUT, strategy: chosen.stateful ? 'recreate' : 'rolling' },
                composeService: null,
            })
        },
        onSuccess: onClose,
    })

    return (
        <FormSheet
            open
            onOpenChange={(next) => {
                if (!next) onClose()
            }}
            title="Add a component"
            description={`A component is one part of ${service.name}: a worker beside its web app, a cache, a database.`}
            submitLabel="Add component"
            size="lg"
            pending={save.pending}
            onSubmit={form.submit((values) => {
                save.mutate(values)
            })}
        >
            <div className="space-y-6">
                <fieldset className="space-y-4">
                    <legend className="mb-2 text-sm font-medium">What does it do?</legend>
                    <PrimitivePicker
                        value={primitive}
                        onChange={(next) => {
                            const chosen = primitiveInfo(next)
                            form.setValues({ primitive: chosen.value, ...(replicasTouched ? {} : { replicas: String(chosen.defaultReplicas) }) })
                        }}
                    />
                </fieldset>
                <Field label="Name" hint="Unique inside this service." error={form.error('name')} required>
                    <TextInput {...form.bind('name')} mono autoComplete="off" />
                </Field>
                <Field label="Image" hint="A reference like redis:7. Leave empty if it is built from this service's source." error={form.error('image')} optional>
                    <TextInput {...form.bind('image')} mono autoComplete="off" />
                </Field>
                <Field label="Copies" hint={defaultsLine(info)} error={form.error('replicas')} required>
                    <TextInput
                        name="replicas"
                        value={form.values.replicas}
                        inputMode="numeric"
                        mono
                        autoComplete="off"
                        onChange={(event) => {
                            setReplicasTouched(true)
                            form.set('replicas', event.target.value)
                        }}
                        onBlur={() => { form.set('replicas', form.values.replicas) }}
                    />
                </Field>
            </div>
        </FormSheet>
    )
}

// ── the composition ──────────────────────────────────────────────────────────

export function ComponentsPanel({ service, apply }: { service: ServiceTopology; apply: ApplyTopology }) {
    const [adding, setAdding] = useState(false)
    const [configuring, setConfiguring] = useState<string | null>(null)
    const [sourceOf, setSourceOf] = useState<string | null>(null)
    const [runnerOf, setRunnerOf] = useState<string | null>(null)
    const [removing, setRemoving] = useState<ComponentDecl | null>(null)
    const remove = useTopologyMutation<string>(apply, {
        label: 'Remove component',
        success: 'Component removed',
        change: (state, componentId) => removeComponent(state, service.serviceId, componentId),
    })
    const target = service.components.find((component) => component.id === configuring)
    const onlyOne = service.components.length <= 1

    const columns: DataTableColumn<ComponentDecl>[] = [
        {
            id: 'name',
            header: 'Component',
            primary: true,
            cell: (component) => (
                <button type="button" className="font-mono hover:underline" onClick={() => { setConfiguring(component.id) }}>
                    {component.name}
                </button>
            ),
        },
        { id: 'primitive', header: 'What it is', cell: (component) => <PrimitiveBadge primitive={component.primitive} /> },
        {
            id: 'provider',
            header: 'Comes from',
            hideBelow: 'lg',
            cell: (component) =>
                component.source !== undefined ? (
                    <span className="text-sm">{describeSource(component.source)}</span>
                ) : component.image ? (
                    <span className="font-mono text-sm">{component.image}</span>
                ) : (
                    <span className="text-muted-foreground">Not recorded</span>
                ),
        },
        { id: 'runner', header: 'Runs as', hideBelow: 'lg', cell: (component) => (component.runner !== undefined ? <span className="text-sm">{describeRunner(component.runner)}</span> : <span className="text-muted-foreground">Defaults</span>) },
        { id: 'replicas', header: 'Copies', align: 'end', cell: (component) => (component.placement.mode === 'global' ? 'Per node' : component.placement.replicas) },
        { id: 'placement', header: 'Placement', hideBelow: 'md', cell: (component) => <span className="text-sm">{placementSummary(component.placement)}</span> },
        { id: 'rollout', header: 'Rollout', hideBelow: 'lg', cell: (component) => <span className="text-sm capitalize">{component.rollout.strategy.replace('-', ' ')}</span> },
    ]

    return (
        <Panel
            title="Components"
            meta={String(service.components.length)}
            description={onlyOne ? 'A service keeps at least one component, so this one cannot be removed.' : `${service.name} is made of ${String(service.components.length)} components that scale, place and roll out on their own.`}
            actions={
                <div className="flex items-center gap-2">
                    <PreviewBadge />
                    <Button variant="primary" onClick={() => { setAdding(true) }}>Add component</Button>
                </div>
            }
        >
            <DataTable
                caption="Components of this service"
                rows={service.components}
                getRowId={(component) => component.id}
                columns={columns}
                maxHeight="none"
                empty={<EmptyState title="No component" hint="A service is made of at least one component." />}
                rowActions={(component) => [
                    { label: 'Source and build', onSelect: () => { setSourceOf(component.id) } },
                    { label: 'How it runs', onSelect: () => { setRunnerOf(component.id) } },
                    { label: 'Placement and rollout', onSelect: () => { setConfiguring(component.id) } },
                    { label: 'Remove component', tone: 'danger', separatorBefore: true, disabled: onlyOne, onSelect: () => { setRemoving(component) } },
                ]}
                rowActionsLabel={(component) => `Actions for component ${component.name}`}
            />
            {sourceOf !== null ? <ChangeSourceSheet projectId={service.projectId} serviceId={service.serviceId} componentId={sourceOf} open onOpenChange={(next) => { if (!next) setSourceOf(null) }} /> : null}
            {runnerOf !== null ? <ChangeRunnerSheet projectId={service.projectId} serviceId={service.serviceId} componentId={runnerOf} open onOpenChange={(next) => { if (!next) setRunnerOf(null) }} /> : null}
            {adding ? <AddComponentSheet service={service} apply={apply} onClose={() => { setAdding(false) }} /> : null}
            {target ? (
                <ComponentSettingsSheet
                    key={target.id}
                    serviceId={service.serviceId}
                    component={target}
                    siblings={service.components}
                    apply={apply}
                    onClose={() => { setConfiguring(null) }}
                />
            ) : null}
            <ConfirmDialog
                open={removing !== null}
                onOpenChange={(open) => { if (!open) setRemoving(null) }}
                title={`Remove component ${removing?.name ?? ''}?`}
                consequence="Its processes and ports go with it, and so do the bindings and routers that point at those ports."
                confirmLabel="Remove component"
                destructive
                onConfirm={() => (removing ? remove.mutateAsync(removing.id) : undefined)}
            />
        </Panel>
    )
}

// ── split or merge ───────────────────────────────────────────────────────────

export function SplitSection({ service, projectId, apply }: { service: ServiceTopology; projectId: string; apply: ApplyTopology }) {
    const router = useRouter()
    const [confirming, setConfirming] = useState(false)
    const origin = service.origin
    const split = useTopologyMutation<void>(apply, {
        label: 'Split into services',
        success: `${service.name} split into ${String(service.components.length)} services`,
        change: (state) => removeService(applySplitPlan(state, planFromService(service), origin.type === 'compose' ? origin.ref : service.name), service.serviceId),
        onSuccess: () => {
            router.push(`/groups`)
        },
    })

    if (origin.type !== 'compose') return null
    const canSplit = service.components.length >= 2 && isLocalService(service.serviceId)
    const reason =
        service.components.length < 2
            ? 'It holds a single component, so there is nothing to separate.'
            : !isLocalService(service.serviceId)
              ? 'It exists in the platform already; only a service imported in this session can be split here.'
              : null

    return (
        <Panel
            title="Split or merge"
            description={`${service.name} came from the compose file ${origin.ref}.`}
            actions={<PreviewBadge />}
            padded
        >
            <div className="space-y-4">
                <div className="space-y-1">
                    <h3 className="text-sm font-medium">Split into services</h3>
                    <p className="text-muted-foreground text-sm">
                        Every component becomes a service of its own, with its own copies, ports, routes and releases. Ports keep their exposure. Bindings that name this service are removed: connect the new services again from their ports tabs.
                    </p>
                    <div className="flex flex-wrap items-center gap-3 pt-1">
                        <Button disabled={!canSplit} onClick={() => { setConfirming(true) }}>Split into services</Button>
                        {reason ? <span className="text-muted-foreground text-sm">{reason}</span> : null}
                    </div>
                </div>
                <div className="space-y-1">
                    <h3 className="text-sm font-medium">Merge into one service</h3>
                    <p className="text-muted-foreground text-sm">
                        To deploy several services together, import the compose file again and choose to group its services.
                    </p>
                    <Button asChild>
                        <AppLink href={`/groups`}>Import a compose file</AppLink>
                    </Button>
                </div>
            </div>
            <ConfirmDialog
                open={confirming}
                onOpenChange={setConfirming}
                title={`Split ${service.name} into ${String(service.components.length)} services?`}
                consequence="This service is replaced by one service per component. Its bindings are removed. Nothing runs yet: this is a preview."
                confirmLabel="Split into services"
                onConfirm={() => split.mutateAsync()}
            />
        </Panel>
    )
}
