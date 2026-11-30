'use client'

import { useState } from 'react'

import { nextId } from '@/mocks/store'
import { AppLink } from '@/lib/app-link'

import { actionsFor, childKinds, isPreviewOwned, KIND_NOUN, needsTypedConfirm, statusAfter } from '../actions'
import { infraEditStore } from '../edits-store'
import { withAddedNode, withHidden, withPatch } from '../edits'
import { blastRadius } from '../query'

import {
    Button,
    ConfirmDialog,
    Field,
    FormSheet,
    InlineAlert,
    rules,
    Select,
    StatusMark,
    TextInput,
    toast,
    useFormState,
    type SelectOption,
} from '@deployer/ui/dashboard'

import type { InfraAction } from '../actions'
import type { InfraGraph, InfraKind, InfraNode, InfraStatus } from '../types'

const STATUS_OPTIONS: readonly SelectOption[] = [
    { value: 'live', label: 'Live' },
    { value: 'motion', label: 'Changing' },
    { value: 'fault', label: 'Failing' },
    { value: 'idle', label: 'Stopped' },
    { value: 'unknown', label: 'Not checked' },
]

const STATUS_WORD: Record<InfraStatus, string> = {
    live: 'Live',
    motion: 'Changing',
    fault: 'Failing',
    idle: 'Stopped',
    unknown: 'Not checked',
}

const STATUS_TONE: Record<InfraStatus, 'live' | 'motion' | 'fault' | 'idle'> = {
    live: 'live',
    motion: 'motion',
    fault: 'fault',
    idle: 'idle',
    unknown: 'idle',
}

function toKind(value: string, allowed: readonly InfraKind[]): InfraKind {
    return allowed.find((kind) => kind === value) ?? allowed[0] ?? 'service'
}

function toStatus(value: string): InfraStatus {
    return value === 'live' || value === 'motion' || value === 'fault' || value === 'unknown'
        ? value
        : value === 'idle'
          ? 'idle'
          : 'unknown'
}

/**
 * Create a child of a container. It is a preview write: the node lives in the graph store for this
 * tab, so the map, the counts and the findings react at once.
 */
export function InfraCreateSheet({
    open,
    onOpenChange,
    parent,
}: {
    open: boolean
    onOpenChange: (open: boolean) => void
    parent: InfraNode
}) {
    const allowed = childKinds(parent.kind)
    const [kind, setKind] = useState<InfraKind>(() => allowed[0] ?? 'service')
    const form = useFormState({
        initial: { label: '', sublabel: '' },
        rules: { label: [rules.required('Enter a name')] },
    })

    const noun = KIND_NOUN[kind]
    const close = (next: boolean) => {
        if (!next) form.reset()
        onOpenChange(next)
    }

    return (
        <FormSheet
            open={open}
            onOpenChange={close}
            title={`Add inside ${parent.label}`}
            description={`A new ${noun} appears under ${parent.label} in the graph. This is preview data kept in this tab; nothing is sent to the server.`}
            submitLabel={`Add ${noun}`}
            onSubmit={form.submit((values) => {
                const raw = nextId('node')
                const id =
                    kind === 'environment'
                        ? `env:${raw}`
                        : kind === 'project'
                          ? `project:${raw}`
                          : `mock:${kind}:${raw}`
                const child: InfraNode = {
                    id,
                    kind,
                    label: values.label.trim(),
                    sublabel:
                        values.sublabel.trim() === ''
                            ? KIND_NOUN[kind]
                            : values.sublabel.trim(),
                    parentId: parent.id,
                    scope:
                        kind === 'provider' ||
                        (kind === 'tool' && parent.kind === 'organization')
                            ? 'global'
                            : parent.scope,
                    status:
                        kind === 'project' ||
                        kind === 'environment' ||
                        kind === 'domain' ||
                        kind === 'provider'
                            ? 'unknown'
                            : 'idle',
                    projectId: kind === 'project' ? raw : parent.projectId,
                    environmentId:
                        kind === 'environment' ? raw : parent.environmentId,
                    envKind: kind === 'environment' ? 'custom' : parent.envKind,
                    previewId: null,
                    href: null,
                    meta: {},
                }
                infraEditStore.update((current) => withAddedNode(current, child))
                toast.success(`${noun.charAt(0).toUpperCase()}${noun.slice(1)} added`, { description: 'It is in the graph preview for this tab.' })
                form.reset()
                onOpenChange(false)
            })}
        >
            <div className="space-y-4">
                <InlineAlert tone="info">
                    The graph write API is not built yet. This adds a node to the map in this tab,
                    with the actions, links and findings it can compute.
                </InlineAlert>
                {allowed.length > 1 ? (
                    <Field label="Kind">
                        <Select
                            value={kind}
                            onValueChange={(value) => {
                                setKind(toKind(value, allowed))
                            }}
                            options={allowed.map((entry) => ({
                                value: entry,
                                label: KIND_NOUN[entry],
                            }))}
                        />
                    </Field>
                ) : (
                    <p className="text-muted-foreground text-sm">
                        A new {noun}.
                    </p>
                )}
                <Field label="Name" error={form.error('label')} required>
                    <TextInput {...form.bind('label')} autoComplete="off" />
                </Field>
                <Field
                    label="Summary"
                    hint="One quiet line under the name, like “2 replicas” or “app.example.com”."
                    optional
                >
                    <TextInput {...form.bind('sublabel')} autoComplete="off" />
                </Field>
            </div>
        </FormSheet>
    )
}

/** Rename a node, or set its state. The kind is not editable. */
export function InfraEditSheet({
    open,
    onOpenChange,
    node,
}: {
    open: boolean
    onOpenChange: (open: boolean) => void
    node: InfraNode
}) {
    const form = useFormState({
        initial: {
            label: node.label,
            sublabel: node.sublabel,
            status: node.status,
        },
        rules: { label: [rules.required('Enter a name')] },
    })
    const runnable =
        node.kind === 'service' ||
        node.kind === 'database' ||
        node.kind === 'worker' ||
        node.kind === 'job' ||
        node.kind === 'platform'

    return (
        <FormSheet
            open={open}
            onOpenChange={(next) => {
                if (!next) form.reset()
                onOpenChange(next)
            }}
            title={node.kind === 'organization' ? 'Rename organization' : `Edit ${KIND_NOUN[node.kind]}`}
            description="This changes the graph preview in this tab. The node's own page still owns its real settings."
            submitLabel="Save changes"
            onSubmit={form.submit((values) => {
                infraEditStore.update((current) =>
                    withPatch(current, node.id, {
                        label: values.label.trim(),
                        sublabel: values.sublabel.trim(),
                        ...(runnable ? { status: toStatus(values.status) } : {}),
                    })
                )
                toast.success('Changes saved', { description: `${values.label.trim()} is updated in the graph preview.` })
                onOpenChange(false)
            })}
        >
            <div className="space-y-4">
                <Field label="Name" error={form.error('label')} required>
                    <TextInput {...form.bind('label')} autoComplete="off" />
                </Field>
                <Field label="Summary" optional>
                    <TextInput {...form.bind('sublabel')} autoComplete="off" />
                </Field>
                {runnable ? (
                    <Field label="State">
                        <Select
                            value={form.values.status}
                            onValueChange={(value) => {
                                form.set('status', toStatus(value))
                            }}
                            options={STATUS_OPTIONS}
                        />
                    </Field>
                ) : null}
                <p className="text-muted-foreground flex items-center gap-2 text-sm">
                    <StatusMark tone={STATUS_TONE[node.status]} word={STATUS_WORD[node.status]} />
                    {node.kind === 'preview'
                        ? 'A preview deployment: it is a mode of its service, not an environment.'
                        : null}
                </p>
            </div>
        </FormSheet>
    )
}

/** The actions of one node, with the sheets and confirmations they open. */
export function InfraNodeActions({
    graph,
    node,
}: {
    graph: InfraGraph
    node: InfraNode
}) {
    const actions = actionsFor(node)
    const [creating, setCreating] = useState(false)
    const [editing, setEditing] = useState(false)
    const [removing, setRemoving] = useState(false)
    const radius = blastRadius(graph, node.id).ordered.filter(
        (entry) => entry.kind !== 'router' && entry.kind !== 'lb'
    )
    const noun = KIND_NOUN[node.kind]
    const local = isPreviewOwned(node)

    function perform(action: InfraAction) {
        switch (action.verb) {
            case 'create':
                setCreating(true)
                return
            case 'edit':
                setEditing(true)
                return
            case 'remove':
                setRemoving(true)
                return
            case 'start':
            case 'stop': {
                const status = statusAfter(action.verb)
                infraEditStore.update((current) =>
                    withPatch(current, node.id, { status })
                )
                toast.success(action.verb === 'start' ? `${noun} started` : `${noun} stopped`, {
                    description: 'The graph preview shows the new state; the runtime is not changed.',
                })
                return
            }
            default:
                return
        }
    }

    const dependents =
        radius.length === 0
            ? 'Nothing else in the graph depends on it.'
            : `${String(radius.length)} ${radius.length === 1 ? 'thing depends' : 'things depend'} on it: ${radius
                  .slice(0, 4)
                  .map((entry) => entry.label)
                  .join(', ')}${radius.length > 4 ? ' and more' : ''}.`
    const consequence = `${dependents} ${
        local
            ? 'It is deleted from the graph preview in this tab; the backend for it is not built.'
            : 'The real resource is not deleted: its own page owns that. This removes it from the graph in this tab.'
    }`

    return (
        <div className="flex flex-col gap-3">
            <div className="flex flex-wrap gap-2">
                {actions.map((action) =>
                    action.verb === 'open' && node.href !== null ? (
                        <Button key={action.id} asChild size="sm" variant="secondary">
                            <AppLink href={node.href}>{action.label}</AppLink>
                        </Button>
                    ) : (
                        <Button
                            key={action.id}
                            size="sm"
                            variant={action.verb === 'remove' ? 'quiet' : 'secondary'}
                            onClick={() => {
                                perform(action)
                            }}
                            {...(action.verb === 'remove' ? { 'aria-label': action.label } : {})}
                        >
                            {action.label}
                        </Button>
                    )
                )}
            </div>

            {creating ? (
                <InfraCreateSheet
                    key={`create:${node.id}`}
                    open
                    onOpenChange={(next) => {
                        setCreating(next)
                    }}
                    parent={node}
                />
            ) : null}

            {editing ? (
                <InfraEditSheet
                    key={`edit:${node.id}:${node.label}`}
                    open
                    onOpenChange={(next) => {
                        setEditing(next)
                    }}
                    node={node}
                />
            ) : null}

            <ConfirmDialog
                open={removing}
                onOpenChange={(next) => {
                    setRemoving(next)
                }}
                title={
                    local
                        ? `Delete ${noun} ${node.label}?`
                        : `Remove ${node.label} from this view?`
                }
                consequence={consequence}
                confirmLabel={local ? `Delete ${noun}` : 'Remove from view'}
                destructive
                {...(needsTypedConfirm(node) ? { confirmPhrase: node.label } : {})}
                onConfirm={() => {
                    const before = infraEditStore.get()
                    infraEditStore.update((current) => withHidden(current, node.id))
                    toast(local ? `${noun} deleted` : 'Removed from the view', {
                        description: `${node.label} and anything inside it are hidden until you undo.`,
                        action: {
                            label: 'Undo',
                            onClick: () => {
                                infraEditStore.set(before)
                            },
                        },
                    })
                }}
            />
        </div>
    )
}
