'use client'

import {
    ArrowDown,
    ArrowUp,
    ArrowUpLeft,
    Check,
    ChevronRight,
    Circle,
    Lock,
    Pencil,
    Plus,
    Trash2,
    X,
} from 'lucide-react'
import { useState } from 'react'

import {
    Button,
    ConfirmDialog,
    EmptyState,
    Field,
    IconButton,
    InlineAlert,
    Panel,
    Switch,
    TextInput,
    cn,
} from '@deployer/ui/dashboard'

import {
    canEditDeclaration,
    environmentProblem,
    servicesInEnvironment,
    showsEnvironmentUi,
    visibleEnvironments,
    type VisibleEnvironment,
} from '../environments/environments'
import {
    addEnvironment,
    kindForTier,
    removeEnvironmentProblem,
    suggestedEnvironmentNames,
    type RunIn,
} from '../environments/environments-defaults'
import { groupById, pathOfNode, servicesBelow } from '../core/path'
import { removeEnvironment, updateEnvironment } from '../core/state'
import {
    tierOf,
    type EnvDeclaration,
    type EnvTier,
    type TreeState,
} from '../core/types'

import { EnvironmentExplainer } from './environments/environment-explainer'
import { EnvironmentMatrix } from './environments/environment-matrix'
import { plural, TIER_GLYPH, TIER_LABEL } from './environments/kind'

type Apply = (change: (current: TreeState) => TreeState, label?: string) => void

type RunMode = 'none' | 'all' | 'choose'

const RUN_CHOICES: readonly { value: RunMode; label: string }[] = [
    { value: 'none', label: 'None for now' },
    { value: 'all', label: 'Every service below' },
    { value: 'choose', label: 'Choose services' },
]

/**
 * Environments are a dimension declared on groups, not nodes of the tree: a name, a tier that
 * policies read (production or other), and a promotion order. A group starts with one environment,
 * production; everything else is added by hand and named by you. Everything below inherits them; a
 * lower group may add its own but cannot rename or remove one an ancestor enforced. Services opt
 * in and get one instance for each. Previews are separate and borrow one of these.
 *
 * With one environment the screen is calm: no pipeline, no matrix, no instance chips.
 */
export function EnvironmentsPanel({
    state,
    apply,
    groupId,
    readOnly = false,
    onNavigate,
}: {
    state: TreeState
    apply: Apply
    groupId: string
    readOnly?: boolean
    onNavigate?: (tab: string) => void
}) {
    const [name, setName] = useState('')
    const [production, setProduction] = useState(false)
    const [copyFromProduction, setCopyFromProduction] = useState(false)
    const [enforced, setEnforced] = useState(false)
    const [runMode, setRunMode] = useState<RunMode>('none')
    const [chosen, setChosen] = useState<string[]>([])
    const [formOpen, setFormOpen] = useState(false)
    const [removing, setRemoving] = useState<EnvDeclaration | null>(null)
    const [editing, setEditing] = useState<EnvDeclaration | null>(null)
    const [editName, setEditName] = useState('')
    const [editProduction, setEditProduction] = useState(false)
    const [editEnforced, setEditEnforced] = useState(false)

    const own = state.environments
        .filter((entry) => entry.nodeId === groupId)
        .sort((a, b) => a.order - b.order || a.name.localeCompare(b.name))
    const visible = visibleEnvironments(state, groupId)
    const many = showsEnvironmentUi(state, groupId)
    const below = servicesBelow(state, groupId)
    const belowIds = new Set(below.map((service) => service.id))
    const tier: EnvTier = production ? 'production' : 'other'
    const problem =
        name === ''
            ? null
            : environmentProblem(state, groupId, {
                  name,
                  kind: kindForTier(tier),
                  tier,
                  enforced,
              })
    const editTier: EnvTier = editProduction ? 'production' : 'other'
    const editProblem =
        editing === null
            ? null
            : environmentProblem(
                  state,
                  editing.nodeId,
                  {
                      name: editName,
                      kind: kindForTier(editTier),
                      tier: editTier,
                  },
                  editing.id
              )
    const suggestions = suggestedEnvironmentNames(state, groupId)
    const formShown = !readOnly && visible.length > 0 && (many || formOpen)

    function resetForm() {
        setName('')
        setProduction(false)
        setCopyFromProduction(false)
        setEnforced(false)
        setRunMode('none')
        setChosen([])
        setFormOpen(false)
    }

    function add() {
        if (name === '' || problem !== null) return
        const runIn: RunIn =
            runMode === 'all' ? 'all' : runMode === 'choose' ? chosen : 'none'
        const added = name
        apply(
            (current) =>
                addEnvironment(current, groupId, {
                    name: added,
                    production,
                    copyFromProduction,
                    enforced,
                    runIn,
                }),
            `Added environment ${added}`
        )
        resetForm()
    }

    function addProduction() {
        apply(
            (current) =>
                addEnvironment(current, groupId, {
                    name: 'production',
                    production: true,
                }),
            'Added environment production'
        )
    }

    function startEdit(row: EnvDeclaration) {
        setEditing(row)
        setEditName(row.name)
        setEditProduction(tierOf(row.kind) === 'production')
        setEditEnforced(row.enforced)
    }

    function saveEdit() {
        if (editing === null || editProblem !== null) return
        const row = editing
        // Keep the stored kind when the tier did not change, so nothing is rewritten for no reason.
        const kind =
            editTier === tierOf(row.kind) ? row.kind : kindForTier(editTier)
        apply(
            (current) =>
                updateEnvironment(current, row.id, {
                    name: editName,
                    kind,
                    enforced: editEnforced,
                }),
            `Changed environment ${editName}`
        )
        setEditing(null)
    }

    function move(declarationId: string, by: -1 | 1) {
        const index = own.findIndex((entry) => entry.id === declarationId)
        const other = own[index + by]
        const here = own[index]
        if (other === undefined || here === undefined) return
        // Rewrite the order of the whole list so equal values cannot hide a swap.
        const next = own.map((entry) => entry.id)
        next[index] = other.id
        next[index + by] = here.id
        apply(
            (current) => ({
                ...current,
                environments: current.environments.map((entry) => {
                    const position = next.indexOf(entry.id)
                    return position === -1
                        ? entry
                        : { ...entry, order: position }
                }),
            }),
            'Reordered environments'
        )
    }

    const affected =
        removing === null
            ? []
            : servicesInEnvironment(state, removing.name).filter((id) =>
                  belowIds.has(id)
              )
    const removeConsequence =
        removing === null
            ? ''
            : affected.length === 0
              ? 'No service runs here yet, so no instance is lost. Settings scoped to it stay but no longer apply. This cannot be undone.'
              : `${plural(affected.length, 'service loses its', 'services lose their')} ${removing.name} instance. Settings scoped to it stay but no longer apply. This cannot be undone.`

    /** One environment as a card: its name, tier as a word and a glyph, where it comes from, who runs here. */
    function card(env: VisibleEnvironment, calm: boolean) {
        const Glyph = TIER_GLYPH[env.tier]
        const inherited = env.declaredBy !== groupId
        const row = own.find((entry) => entry.name === env.name)
        const ownIndex =
            row === undefined
                ? -1
                : own.findIndex((entry) => entry.id === row.id)
        const editable =
            !readOnly &&
            row !== undefined &&
            canEditDeclaration(state, row, groupId)
        const users = servicesInEnvironment(state, env.name).filter((id) =>
            belowIds.has(id)
        ).length
        const isEditing = row !== undefined && editing?.id === row.id
        const keepReason =
            row === undefined ? null : removeEnvironmentProblem(state, row.id)

        if (isEditing) {
            return (
                <div className="space-y-3">
                    <Field label="Name" error={editProblem ?? undefined}>
                        <TextInput
                            aria-label={`Name of ${env.name}`}
                            value={editName}
                            autoComplete="off"
                            onChange={(event) => {
                                setEditName(event.target.value)
                            }}
                        />
                    </Field>
                    <Switch
                        checked={editProduction}
                        onCheckedChange={setEditProduction}
                        label="Is this production?"
                        description="Production environments get approvals, and previews never write to them."
                    />
                    <Switch
                        checked={editEnforced}
                        onCheckedChange={setEditEnforced}
                        label="Enforce"
                        description="Groups below cannot rename or remove it."
                    />
                    <div className="flex gap-1">
                        <Button
                            size="sm"
                            variant="primary"
                            iconStart={<Check aria-hidden />}
                            disabled={editProblem !== null}
                            onClick={saveEdit}
                        >
                            Save
                        </Button>
                        <Button
                            size="sm"
                            iconStart={<X aria-hidden />}
                            onClick={() => {
                                setEditing(null)
                            }}
                        >
                            Cancel
                        </Button>
                    </div>
                </div>
            )
        }

        return (
            <div className="space-y-2">
                <div className="flex items-start gap-3">
                    <span
                        aria-hidden
                        className={cn(
                            'grid shrink-0 place-items-center rounded-lg',
                            calm
                                ? 'bg-live-soft text-live size-10'
                                : 'bg-muted text-muted-foreground size-8'
                        )}
                    >
                        <Glyph className={calm ? 'size-5' : 'size-4'} />
                    </span>
                    <div className="min-w-0 flex-1">
                        <p
                            className={cn(
                                'font-medium break-words',
                                calm && 'text-lg'
                            )}
                        >
                            {env.name}
                        </p>
                        <p className="text-muted-foreground text-xs">
                            {TIER_LABEL[env.tier]}
                        </p>
                    </div>
                    {env.enforced ? (
                        <span className="border-foreground/40 bg-muted inline-flex h-6 items-center gap-1 rounded-md border px-1.5 text-xs font-medium">
                            <Lock aria-hidden className="size-3" />
                            Enforced
                        </span>
                    ) : null}
                </div>
                <p className="text-muted-foreground flex items-center gap-1 text-xs">
                    {inherited ? (
                        <>
                            <ArrowUpLeft
                                aria-hidden
                                className="size-3.5 shrink-0"
                            />
                            Inherited, from{' '}
                            {groupById(state, env.declaredBy)?.name ??
                                pathOfNode(state, env.declaredBy)}
                        </>
                    ) : (
                        <>
                            <Circle
                                aria-hidden
                                className="text-live size-2 shrink-0 fill-current"
                            />
                            Declared here
                        </>
                    )}
                </p>
                <p className="text-muted-foreground text-xs tabular-nums">
                    {calm && users === 0
                        ? 'No service runs here yet.'
                        : calm && users === below.length
                          ? 'Every service below runs here.'
                          : `${plural(users, 'service runs', 'services run')} here`}
                </p>
                {editable ? (
                    <div className="-ml-1 flex flex-wrap items-center gap-0.5">
                        <IconButton
                            aria-label={`Edit ${env.name}`}
                            size="sm"
                            variant="quiet"
                            onClick={() => {
                                startEdit(row)
                            }}
                        >
                            <Pencil />
                        </IconButton>
                        {many ? (
                            <>
                                <IconButton
                                    aria-label={`Move ${env.name} earlier`}
                                    size="sm"
                                    variant="quiet"
                                    disabled={ownIndex <= 0}
                                    onClick={() => {
                                        move(row.id, -1)
                                    }}
                                >
                                    <ArrowUp />
                                </IconButton>
                                <IconButton
                                    aria-label={`Move ${env.name} later`}
                                    size="sm"
                                    variant="quiet"
                                    disabled={ownIndex === own.length - 1}
                                    onClick={() => {
                                        move(row.id, 1)
                                    }}
                                >
                                    <ArrowDown />
                                </IconButton>
                            </>
                        ) : null}
                        {keepReason === null ? (
                            <IconButton
                                aria-label={`Remove ${env.name}`}
                                size="sm"
                                variant="quiet"
                                onClick={() => {
                                    setRemoving(row)
                                }}
                            >
                                <Trash2 />
                            </IconButton>
                        ) : (
                            <span className="text-muted-foreground px-1 text-xs">
                                {keepReason}
                            </span>
                        )}
                    </div>
                ) : row !== undefined && !readOnly ? (
                    <p className="text-muted-foreground flex items-center gap-1 text-xs">
                        <Lock aria-hidden className="size-3" />
                        Enforced above, so it stays
                    </p>
                ) : null}
            </div>
        )
    }

    const sortedBelow = [...below]
        .map((service) => ({ service, path: pathOfNode(state, service.id) }))
        .sort((a, b) => a.path.localeCompare(b.path))

    return (
        <div className="space-y-6">
            {visible.length === 0 ? (
                <Panel title="Where this group runs" padded>
                    <EmptyState
                        className="px-0 py-2"
                        title="No environment yet"
                        hint="A group runs its services in an environment. Start with production, the real one. You can add others, named as you like, whenever you need a place to test."
                        action={
                            readOnly ? undefined : (
                                <Button
                                    variant="primary"
                                    iconStart={<Plus aria-hidden />}
                                    onClick={addProduction}
                                >
                                    Add production
                                </Button>
                            )
                        }
                    />
                </Panel>
            ) : !many ? (
                <Panel title="Where this group runs" padded>
                    <div className="space-y-5">
                        <ul className="space-y-3">
                            {visible.map((env) => (
                                <li
                                    key={env.name}
                                    className="bg-card border-border rounded-xl border px-4 py-4"
                                >
                                    {card(env, true)}
                                </li>
                            ))}
                        </ul>
                        <div className="bg-muted/40 border-border flex flex-wrap items-center justify-between gap-x-6 gap-y-3 rounded-xl border px-4 py-4">
                            <div className="min-w-0 max-w-prose space-y-1">
                                <p className="font-medium">
                                    One environment is enough to start
                                </p>
                                <p className="text-muted-foreground text-sm">
                                    Add another when you want a place to test
                                    before production. Until then, everything
                                    below runs in production.
                                </p>
                            </div>
                            {readOnly || formOpen ? null : (
                                <Button
                                    variant="primary"
                                    iconStart={<Plus aria-hidden />}
                                    onClick={() => {
                                        setFormOpen(true)
                                    }}
                                >
                                    Add another environment
                                </Button>
                            )}
                        </div>
                        {readOnly ||
                        formOpen ||
                        suggestions.length === 0 ? null : (
                            <div className="flex flex-wrap items-center gap-2 text-sm">
                                <span className="text-muted-foreground">
                                    Common names
                                </span>
                                {suggestions.map((suggestion) => (
                                    <button
                                        key={suggestion}
                                        type="button"
                                        className="border-border bg-card hover:bg-muted focus-visible:outline-ring h-8 rounded-md border px-2.5 text-sm focus-visible:outline-2"
                                        onClick={() => {
                                            setName(suggestion)
                                            setFormOpen(true)
                                        }}
                                    >
                                        {suggestion}
                                    </button>
                                ))}
                            </div>
                        )}
                    </div>
                </Panel>
            ) : (
                <Panel
                    title="Promotion order"
                    meta={String(visible.length)}
                    description="A release moves through these from first to last."
                    padded
                >
                    <ol className="flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-stretch">
                        {visible.map((env, index) => {
                            const inherited = env.declaredBy !== groupId
                            return (
                                <li
                                    key={env.name}
                                    className="flex flex-col sm:flex-row sm:items-center"
                                >
                                    {index > 0 ? (
                                        <span
                                            aria-hidden
                                            className="text-muted-foreground flex justify-center py-0.5 sm:px-1 sm:py-0"
                                        >
                                            <ArrowDown className="size-4 sm:hidden" />
                                            <ChevronRight className="hidden size-4 sm:block" />
                                        </span>
                                    ) : null}
                                    <div
                                        className={cn(
                                            'bg-card h-full min-w-52 rounded-lg border px-3 py-2',
                                            inherited
                                                ? 'border-border'
                                                : 'border-primary'
                                        )}
                                    >
                                        {card(env, false)}
                                    </div>
                                </li>
                            )
                        })}
                    </ol>
                </Panel>
            )}

            {formShown ? (
                <Panel
                    title={
                        many ? 'Add an environment' : 'Add another environment'
                    }
                    description={
                        many
                            ? 'One that is not production joins before production in the pipeline. Reorder it afterwards.'
                            : 'It joins before production, so a release moves through it first. Nothing runs there until you choose.'
                    }
                    padded
                >
                    <form
                        className="grid gap-5"
                        onSubmit={(event) => {
                            event.preventDefault()
                            add()
                        }}
                    >
                        <Field
                            label="Name"
                            hint="Lowercase letters, digits and dashes. The same name below is the same environment."
                            error={problem ?? undefined}
                        >
                            <TextInput
                                value={name}
                                autoComplete="off"
                                placeholder="staging"
                                onChange={(event) => {
                                    setName(event.target.value)
                                }}
                            />
                        </Field>
                        <Switch
                            checked={production}
                            onCheckedChange={setProduction}
                            label="Is this production?"
                            description="Production environments get approvals and freeze windows, and previews never write to them. Leave it off for a place to test or stage."
                        />
                        <Switch
                            checked={copyFromProduction}
                            onCheckedChange={setCopyFromProduction}
                            label="Start from production"
                            description="Copy production-scoped placement and domain settings into this environment. It never copies secrets, data or service instances."
                        />
                        {sortedBelow.length === 0 ? null : (
                            <fieldset className="space-y-2">
                                <legend className="text-sm font-medium">
                                    Services that run here
                                </legend>
                                <div className="flex flex-wrap gap-2">
                                    {RUN_CHOICES.map((choice) => (
                                        <label
                                            key={choice.value}
                                            className={cn(
                                                'border-border bg-card flex cursor-pointer items-center rounded-lg border px-3 py-1.5 text-sm',
                                                'has-[:checked]:border-primary has-[:checked]:bg-live-soft has-[:focus-visible]:ring-primary has-[:focus-visible]:ring-2'
                                            )}
                                        >
                                            <input
                                                type="radio"
                                                name="run-mode"
                                                className="sr-only"
                                                checked={
                                                    runMode === choice.value
                                                }
                                                onChange={() => {
                                                    setRunMode(choice.value)
                                                }}
                                            />
                                            {choice.value === 'all'
                                                ? `Every service below (${String(sortedBelow.length)})`
                                                : choice.label}
                                        </label>
                                    ))}
                                </div>
                                <p className="text-muted-foreground text-sm">
                                    Services keep running where they run now.
                                    Adding an environment never creates an
                                    instance by itself.
                                </p>
                                {runMode === 'choose' ? (
                                    <ul className="border-border max-h-60 divide-y overflow-auto rounded-lg border">
                                        {sortedBelow.map(
                                            ({ service, path }) => (
                                                <li key={service.id}>
                                                    <label className="flex cursor-pointer items-center gap-3 px-3 py-2 text-sm">
                                                        <input
                                                            type="checkbox"
                                                            className="size-4"
                                                            checked={chosen.includes(
                                                                service.id
                                                            )}
                                                            onChange={(
                                                                event
                                                            ) => {
                                                                setChosen(
                                                                    (now) =>
                                                                        event
                                                                            .target
                                                                            .checked
                                                                            ? [
                                                                                  ...now,
                                                                                  service.id,
                                                                              ]
                                                                            : now.filter(
                                                                                  (
                                                                                      id
                                                                                  ) =>
                                                                                      id !==
                                                                                      service.id
                                                                              )
                                                                )
                                                            }}
                                                        />
                                                        <span className="min-w-0">
                                                            <span className="block truncate font-medium">
                                                                {service.name}
                                                            </span>
                                                            <span className="text-muted-foreground block truncate font-mono text-xs">
                                                                {path}
                                                            </span>
                                                        </span>
                                                    </label>
                                                </li>
                                            )
                                        )}
                                    </ul>
                                ) : null}
                            </fieldset>
                        )}
                        <Switch
                            checked={enforced}
                            onCheckedChange={setEnforced}
                            label="Enforce"
                            description="Groups below may add environments but not rename or remove this one."
                        />
                        <div className="flex flex-wrap gap-2">
                            <Button
                                type="submit"
                                variant="primary"
                                iconStart={<Plus aria-hidden />}
                                disabled={name === '' || problem !== null}
                            >
                                Add environment
                            </Button>
                            {many ? null : (
                                <Button type="button" onClick={resetForm}>
                                    Cancel
                                </Button>
                            )}
                        </div>
                    </form>
                </Panel>
            ) : null}

            <EnvironmentMatrix
                state={state}
                apply={apply}
                groupId={groupId}
                readOnly={readOnly}
            />

            <EnvironmentExplainer
                onPreviews={
                    onNavigate === undefined
                        ? undefined
                        : () => {
                              onNavigate('previews')
                          }
                }
            />

            <InlineAlert
                tone="info"
                title="When to use separate groups instead"
            >
                Environments are for the same product at different stages. If
                two copies need a different owner, a different cloud account or
                a different regulation, such as data that must stay in the EU,
                make two groups. Each then has its own environments, settings
                and access.
            </InlineAlert>

            <ConfirmDialog
                open={removing !== null}
                onOpenChange={(open) => {
                    if (!open) setRemoving(null)
                }}
                title={`Remove environment ${removing?.name ?? ''}?`}
                consequence={removeConsequence}
                confirmLabel="Remove environment"
                onConfirm={() => {
                    if (removing !== null) {
                        const id = removing.id
                        apply(
                            (current) => removeEnvironment(current, id),
                            `Removed environment ${removing.name}`
                        )
                    }
                }}
            />
        </div>
    )
}
