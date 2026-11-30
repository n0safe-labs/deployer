'use client'

import { Minus, Plus, X } from 'lucide-react'
import { useState } from 'react'

import {
    Button,
    Field,
    FormSheet,
    IconButton,
    InlineAlert,
    ProgressBar,
    RadioGroup,
    SegmentedControl,
    Select,
    Switch,
    TextInput,
} from '@deployer/ui/dashboard'

import { useTopologyMutation, type ApplyTopology } from '../hooks'
import { setPlacement, setRollout } from '../state'
import { PrimitiveBadge } from './atoms'
import { pick, wholeNumber } from './shared'

import type { ComponentDecl, PlacementMode, PlacementPolicy, RolloutPolicy, RolloutStrategy } from '../types'

/**
 * The placement and rollout of one component, edited together and saved with `setPlacement` and
 * `setRollout`. Numbers are kept as the text the person typed and turned into numbers only when
 * saving; every rule that fails is shown beside its field and blocks the save.
 */

export function placementSummary(placement: PlacementPolicy): string {
    const copies = (count: number) => `${String(count)} ${count === 1 ? 'copy' : 'copies'}`
    const base =
        placement.mode === 'global'
            ? 'One on every matching node'
            : placement.mode === 'stateful'
              ? `${copies(placement.replicas)}, each with its own volume`
              : `${copies(placement.replicas)} anywhere that fits`
    const extras: string[] = []
    if (placement.spread) extras.push(`spread by ${placement.spread.by}`)
    const labels = Object.keys(placement.nodeSelector).length
    if (labels > 0) extras.push(`${String(labels)} node ${labels === 1 ? 'label' : 'labels'}`)
    return extras.length > 0 ? `${base}, ${extras.join(', ')}` : base
}

const MODES: readonly PlacementMode[] = ['replicated', 'global', 'stateful']
const MODE_OPTIONS = [
    { value: 'replicated', label: 'Replicated', description: 'A number of identical copies, placed anywhere that fits. The usual choice for apps and APIs.' },
    { value: 'global', label: 'One on every node', description: 'Exactly one copy on each matching node: a node agent, a log shipper.' },
    { value: 'stateful', label: 'Stateful', description: 'Copies with a stable name (db-0, db-1) and their own volume, kept when they restart.' },
] as const

const STRATEGIES: readonly RolloutStrategy[] = ['rolling', 'recreate', 'blue-green', 'canary']
const STRATEGY_OPTIONS = [
    { value: 'rolling', label: 'Rolling', description: 'Replace copies a few at a time. No downtime when there is more than one copy.' },
    { value: 'recreate', label: 'Recreate', description: 'Stop the old version, then start the new one. A short gap; right for what cannot run twice.' },
    { value: 'blue-green', label: 'Blue-green', description: 'Start the new version beside the old one, then switch all traffic at once. Needs room for double the copies.' },
    { value: 'canary', label: 'Canary', description: 'Send a small share of traffic to the new version, pause, then widen it step by step.' },
] as const

const PRIORITIES = ['low', 'normal', 'high', 'critical'] as const
const SPREADS = ['node', 'zone', 'region'] as const
const AFFINITY = ['prefer', 'require', 'avoid'] as const

interface Draft {
    mode: PlacementMode
    replicas: string
    minAvailable: string
    selector: { key: string; value: string }[]
    spreadOn: boolean
    spreadBy: (typeof SPREADS)[number]
    maxSkew: string
    whenUnsatisfiable: 'schedule' | 'block'
    affinity: { with: string; kind: (typeof AFFINITY)[number] }[]
    priority: (typeof PRIORITIES)[number]
    strategy: RolloutStrategy
    maxSurge: string
    maxUnavailable: string
    steps: { weight: string; pause: string }[]
    autoRollback: boolean
}

function toDraft(component: ComponentDecl): Draft {
    const { placement, rollout } = component
    return {
        mode: placement.mode,
        replicas: String(placement.replicas),
        minAvailable: String(placement.minAvailable),
        selector: Object.entries(placement.nodeSelector).map(([key, value]) => ({ key, value })),
        spreadOn: placement.spread !== null,
        spreadBy: placement.spread?.by ?? 'zone',
        maxSkew: String(placement.spread?.maxSkew ?? 1),
        whenUnsatisfiable: placement.spread?.whenUnsatisfiable ?? 'schedule',
        affinity: placement.affinity.map((entry) => ({ ...entry })),
        priority: placement.priority,
        strategy: rollout.strategy,
        maxSurge: String(rollout.maxSurge),
        maxUnavailable: String(rollout.maxUnavailable),
        steps: rollout.canarySteps.map((step) => ({ weight: String(step.weight), pause: String(step.pauseMinutes) })),
        autoRollback: rollout.autoRollback,
    }
}

type Errors = Partial<Record<'replicas' | 'minAvailable' | 'maxSkew' | 'selector' | 'surge' | 'steps', string>>

function validate(draft: Draft): Errors {
    const errors: Errors = {}
    const replicas = wholeNumber(draft.replicas)
    if (replicas === null) errors.replicas = 'Enter a whole number, 0 or more'
    const minAvailable = wholeNumber(draft.minAvailable)
    if (minAvailable === null) errors.minAvailable = 'Enter a whole number, 0 or more'
    else if (replicas !== null && draft.mode !== 'global' && minAvailable > replicas) {
        errors.minAvailable = `Keep at most ${String(replicas)} available: it cannot exceed the number of copies`
    }
    if (draft.spreadOn) {
        const skew = wholeNumber(draft.maxSkew)
        if (skew === null || skew < 1) errors.maxSkew = 'Enter 1 or more'
    }
    const keys = draft.selector.map((row) => row.key.trim())
    if (keys.some((key) => key === '')) {
        errors.selector = 'Give every label a name, or remove the row'
    } else if (new Set(keys).size !== keys.length) {
        errors.selector = 'Each label name can appear once'
    }
    if (draft.strategy === 'rolling' && (wholeNumber(draft.maxSurge) === null || wholeNumber(draft.maxUnavailable) === null)) {
        errors.surge = 'Enter whole numbers, 0 or more'
    }
    if (draft.strategy === 'canary') {
        if (draft.steps.length === 0) errors.steps = 'Add at least one step'
        else {
            let previous = 0
            for (const step of draft.steps) {
                const weight = wholeNumber(step.weight)
                const pause = wholeNumber(step.pause)
                if (weight === null || weight < 1 || weight > 100) {
                    errors.steps = 'Each share is a whole number from 1 to 100'
                    break
                }
                if (weight <= previous) {
                    errors.steps = 'Each step must send more traffic than the one before'
                    break
                }
                if (pause === null) {
                    errors.steps = 'Each pause is a whole number of minutes, 0 or more'
                    break
                }
                previous = weight
            }
        }
    }
    return errors
}

function fromDraft(draft: Draft): { placement: PlacementPolicy; rollout: RolloutPolicy } {
    const nodeSelector: Record<string, string> = {}
    for (const row of draft.selector) if (row.key.trim() !== '') nodeSelector[row.key.trim()] = row.value.trim()
    return {
        placement: {
            mode: draft.mode,
            replicas: wholeNumber(draft.replicas) ?? 0,
            nodeSelector,
            spread: draft.spreadOn ? { by: draft.spreadBy, maxSkew: wholeNumber(draft.maxSkew) ?? 1, whenUnsatisfiable: draft.whenUnsatisfiable } : null,
            affinity: draft.affinity.filter((entry) => entry.with !== ''),
            minAvailable: wholeNumber(draft.minAvailable) ?? 0,
            priority: draft.priority,
        },
        rollout: {
            strategy: draft.strategy,
            maxSurge: wholeNumber(draft.maxSurge) ?? 0,
            maxUnavailable: wholeNumber(draft.maxUnavailable) ?? 0,
            canarySteps: draft.strategy === 'canary' ? draft.steps.map((step) => ({ weight: wholeNumber(step.weight) ?? 0, pauseMinutes: wholeNumber(step.pause) ?? 0 })) : [],
            autoRollback: draft.autoRollback,
        },
    }
}

function replaceAt<T>(list: readonly T[], index: number, patch: Partial<T>): T[] {
    return list.map((entry, at) => (at === index ? { ...entry, ...patch } : entry))
}

/** A live picture of a canary: each step's share of traffic and the minute it begins. */
function CanaryTimeline({ steps }: { steps: Draft['steps'] }) {
    const valid = steps.every((step) => wholeNumber(step.weight) !== null && wholeNumber(step.pause) !== null)
    if (!valid || steps.length === 0) return null
    let minute = 0
    const rows = steps.map((step) => {
        const row = { at: minute, weight: wholeNumber(step.weight) ?? 0, pause: wholeNumber(step.pause) ?? 0 }
        minute += row.pause
        return row
    })
    return (
        <ol aria-label="Canary timeline" className="border-border space-y-2 rounded-lg border p-3">
            {rows.map((row, index) => (
                <li key={index} className="grid grid-cols-[7rem_1fr] items-center gap-3 text-sm">
                    <span className="text-muted-foreground">Minute {row.at}</span>
                    <ProgressBar value={row.weight} label={`${String(row.weight)} percent of traffic from minute ${String(row.at)}`} tone="idle" showValue />
                </li>
            ))}
            <li className="grid grid-cols-[7rem_1fr] items-center gap-3 text-sm">
                <span className="text-muted-foreground">Minute {minute}</span>
                <span>All traffic moves to the new version; the old one stops.</span>
            </li>
        </ol>
    )
}

export function ComponentSettingsSheet({
    serviceId,
    component,
    siblings,
    apply,
    onClose,
}: {
    serviceId: string
    component: ComponentDecl
    siblings: readonly ComponentDecl[]
    apply: ApplyTopology
    onClose: () => void
}) {
    const [draft, setDraft] = useState<Draft>(() => toDraft(component))
    const [view, setView] = useState<'placement' | 'rollout'>('placement')
    const patch = (next: Partial<Draft>) => {
        setDraft((current) => ({ ...current, ...next }))
    }
    const errors = validate(draft)
    const invalid = Object.keys(errors).length > 0
    const others = siblings.filter((entry) => entry.id !== component.id)
    const replicas = wholeNumber(draft.replicas) ?? 0

    const save = useTopologyMutation<Draft>(apply, {
        label: 'Save component settings',
        success: `Settings of ${component.name} saved`,
        change: (state, values) => {
            const next = fromDraft(values)
            return setRollout(setPlacement(state, serviceId, component.id, next.placement), serviceId, component.id, next.rollout)
        },
        onSuccess: onClose,
    })

    return (
        <FormSheet
            open
            onOpenChange={(next) => {
                if (!next) onClose()
            }}
            title={`Settings of ${component.name}`}
            description="Where the copies run, and how a new version replaces the old one."
            submitLabel="Save settings"
            size="lg"
            pending={save.pending}
            submitDisabled={invalid}
            onSubmit={(event) => {
                event.preventDefault()
                if (!invalid) save.mutate(draft)
            }}
        >
            <div className="space-y-6">
                <div className="flex flex-wrap items-center gap-3">
                    <PrimitiveBadge primitive={component.primitive} />
                    <span className="text-muted-foreground font-mono text-sm">{component.image ?? 'Built from source'}</span>
                </div>
                <SegmentedControl
                    aria-label="Settings to edit"
                    value={view}
                    onValueChange={(next) => { setView(next === 'rollout' ? 'rollout' : 'placement') }}
                    options={[
                        { value: 'placement', label: 'Placement' },
                        { value: 'rollout', label: 'Rollout' },
                    ]}
                />

                {view === 'placement' ? (
                    <div className="space-y-6">
                        <Field label="How it runs" group>
                            <RadioGroup
                                variant="cards"
                                aria-label="Placement mode"
                                value={draft.mode}
                                onValueChange={(next) => { patch({ mode: pick(MODES, next, 'replicated') }) }}
                                options={MODE_OPTIONS}
                            />
                        </Field>

                        {draft.mode === 'global' ? (
                            <p className="text-muted-foreground text-sm">The number of copies follows the number of matching nodes, so there is nothing to count here.</p>
                        ) : (
                            <div className="flex items-end gap-2">
                                <div className="flex-1">
                                    <Field label="Copies" error={errors.replicas} required>
                                        <TextInput value={draft.replicas} inputMode="numeric" mono autoComplete="off" onChange={(event) => { patch({ replicas: event.target.value }) }} />
                                    </Field>
                                </div>
                                <IconButton aria-label="One copy fewer" variant="secondary" disabled={replicas <= 0} onClick={() => { patch({ replicas: String(Math.max(0, replicas - 1)) }) }}>
                                    <Minus aria-hidden />
                                </IconButton>
                                <IconButton aria-label="One copy more" variant="secondary" onClick={() => { patch({ replicas: String(replicas + 1) }) }}>
                                    <Plus aria-hidden />
                                </IconButton>
                            </div>
                        )}

                        <Field
                            label="Always keep available"
                            hint="At least this many copies stay up while a node drains or a rollout runs."
                            error={errors.minAvailable}
                        >
                            <TextInput value={draft.minAvailable} inputMode="numeric" mono autoComplete="off" onChange={(event) => { patch({ minAvailable: event.target.value }) }} />
                        </Field>

                        <Field label="Priority" hint="Higher priority copies are placed first and evicted last when a node is full.">
                            <Select
                                value={draft.priority}
                                onValueChange={(next) => { patch({ priority: pick(PRIORITIES, next, 'normal') }) }}
                                options={[
                                    { value: 'low', label: 'Low' },
                                    { value: 'normal', label: 'Normal' },
                                    { value: 'high', label: 'High' },
                                    { value: 'critical', label: 'Critical', description: 'Evicted last, for what the rest depends on.' },
                                ]}
                            />
                        </Field>

                        <fieldset className="space-y-2">
                            <legend className="text-sm font-medium">Node labels</legend>
                            <p className="text-muted-foreground text-sm">Run only on nodes that carry all of these labels, like disk=ssd.</p>
                            {draft.selector.map((row, index) => (
                                <div key={index} className="flex items-center gap-2">
                                    <TextInput aria-label={`Label ${String(index + 1)} name`} placeholder="disk" mono value={row.key} onChange={(event) => { patch({ selector: replaceAt(draft.selector, index, { key: event.target.value }) }) }} />
                                    <TextInput aria-label={`Label ${String(index + 1)} value`} placeholder="ssd" mono value={row.value} onChange={(event) => { patch({ selector: replaceAt(draft.selector, index, { value: event.target.value }) }) }} />
                                    <IconButton aria-label={`Remove label ${String(index + 1)}`} variant="quiet" onClick={() => { patch({ selector: draft.selector.filter((_, at) => at !== index) }) }}>
                                        <X aria-hidden />
                                    </IconButton>
                                </div>
                            ))}
                            {errors.selector ? <p className="text-fault text-sm">{errors.selector}</p> : null}
                            <Button size="sm" onClick={() => { patch({ selector: [...draft.selector, { key: '', value: '' }] }) }}>Add a label</Button>
                        </fieldset>

                        <div className="space-y-3">
                            <Switch
                                checked={draft.spreadOn}
                                onCheckedChange={(next) => { patch({ spreadOn: next }) }}
                                label="Spread copies out"
                                description="Keep copies on different nodes or zones so one failure does not take them all."
                            />
                            {draft.spreadOn ? (
                                <div className="grid gap-4 sm:grid-cols-3">
                                    <Field label="Spread across">
                                        <Select
                                            value={draft.spreadBy}
                                            onValueChange={(next) => { patch({ spreadBy: pick(SPREADS, next, 'zone') }) }}
                                            options={[
                                                { value: 'node', label: 'Nodes' },
                                                { value: 'zone', label: 'Zones' },
                                                { value: 'region', label: 'Regions' },
                                            ]}
                                        />
                                    </Field>
                                    <Field label="Largest imbalance" hint="Most copies one place may hold beyond another." error={errors.maxSkew}>
                                        <TextInput value={draft.maxSkew} inputMode="numeric" mono autoComplete="off" onChange={(event) => { patch({ maxSkew: event.target.value }) }} />
                                    </Field>
                                    <Field label="If it cannot balance">
                                        <Select
                                            value={draft.whenUnsatisfiable}
                                            onValueChange={(next) => { patch({ whenUnsatisfiable: next === 'block' ? 'block' : 'schedule' }) }}
                                            options={[
                                                { value: 'schedule', label: 'Run anyway', description: 'Place the copy where it fits.' },
                                                { value: 'block', label: 'Hold it back', description: 'Wait until it can be balanced.' },
                                            ]}
                                        />
                                    </Field>
                                </div>
                            ) : null}
                        </div>

                        <fieldset className="space-y-2">
                            <legend className="text-sm font-medium">Placement beside other components</legend>
                            <p className="text-muted-foreground text-sm">Prefer, require or avoid sharing a node with another component of this service.</p>
                            {others.length === 0 ? <p className="text-muted-foreground text-sm">This service has no other component to place beside.</p> : null}
                            {draft.affinity.map((row, index) => (
                                <div key={index} className="flex items-center gap-2">
                                    <div className="w-36 shrink-0">
                                        <Select
                                            aria-label={`Rule ${String(index + 1)} intent`}
                                            value={row.kind}
                                            onValueChange={(next) => { patch({ affinity: replaceAt(draft.affinity, index, { kind: pick(AFFINITY, next, 'prefer') }) }) }}
                                            options={[
                                                { value: 'prefer', label: 'Prefer to share' },
                                                { value: 'require', label: 'Must share' },
                                                { value: 'avoid', label: 'Avoid sharing' },
                                            ]}
                                        />
                                    </div>
                                    <Select
                                        aria-label={`Rule ${String(index + 1)} component`}
                                        value={row.with}
                                        placeholder="Choose a component"
                                        onValueChange={(next) => { patch({ affinity: replaceAt(draft.affinity, index, { with: next }) }) }}
                                        options={others.map((entry) => ({ value: entry.id, label: entry.name }))}
                                    />
                                    <IconButton aria-label={`Remove rule ${String(index + 1)}`} variant="quiet" onClick={() => { patch({ affinity: draft.affinity.filter((_, at) => at !== index) }) }}>
                                        <X aria-hidden />
                                    </IconButton>
                                </div>
                            ))}
                            <Button size="sm" disabled={others.length === 0} onClick={() => { patch({ affinity: [...draft.affinity, { with: others[0]?.id ?? '', kind: 'prefer' }] }) }}>
                                Add a rule
                            </Button>
                        </fieldset>
                    </div>
                ) : (
                    <div className="space-y-6">
                        <Field label="Strategy" group>
                            <RadioGroup
                                variant="cards"
                                aria-label="Rollout strategy"
                                value={draft.strategy}
                                onValueChange={(next) => {
                                    const strategy = pick(STRATEGIES, next, 'rolling')
                                    patch({
                                        strategy,
                                        ...(strategy === 'canary' && draft.steps.length === 0 ? { steps: [{ weight: '10', pause: '5' }, { weight: '50', pause: '10' }] } : {}),
                                    })
                                }}
                                options={STRATEGY_OPTIONS}
                            />
                        </Field>

                        {draft.strategy === 'rolling' ? (
                            <div className="space-y-3">
                                <div className="grid gap-4 sm:grid-cols-2">
                                    <Field label="Extra copies at once" hint="How many new copies may start beyond the normal number.">
                                        <TextInput value={draft.maxSurge} inputMode="numeric" mono autoComplete="off" onChange={(event) => { patch({ maxSurge: event.target.value }) }} />
                                    </Field>
                                    <Field label="Copies down at once" hint="How many old copies may stop before replacements are ready.">
                                        <TextInput value={draft.maxUnavailable} inputMode="numeric" mono autoComplete="off" onChange={(event) => { patch({ maxUnavailable: event.target.value }) }} />
                                    </Field>
                                </div>
                                {errors.surge ? <p className="text-fault text-sm">{errors.surge}</p> : null}
                                {wholeNumber(draft.maxSurge) === 0 && wholeNumber(draft.maxUnavailable) === 0 ? (
                                    <InlineAlert tone="warn">With no extra copy and none allowed down, a rolling rollout cannot move. Allow one of them.</InlineAlert>
                                ) : null}
                            </div>
                        ) : null}

                        {draft.strategy === 'canary' ? (
                            <fieldset className="space-y-3">
                                <legend className="text-sm font-medium">Canary steps</legend>
                                <p className="text-muted-foreground text-sm">Each step sends a share of traffic to the new version, then waits.</p>
                                {draft.steps.map((step, index) => (
                                    <div key={index} className="flex items-end gap-2">
                                        <Field label={index === 0 ? 'Traffic share (%)' : 'Share (%)'}>
                                            <TextInput value={step.weight} inputMode="numeric" mono autoComplete="off" onChange={(event) => { patch({ steps: replaceAt(draft.steps, index, { weight: event.target.value }) }) }} />
                                        </Field>
                                        <Field label={index === 0 ? 'Then wait (minutes)' : 'Wait (minutes)'}>
                                            <TextInput value={step.pause} inputMode="numeric" mono autoComplete="off" onChange={(event) => { patch({ steps: replaceAt(draft.steps, index, { pause: event.target.value }) }) }} />
                                        </Field>
                                        <IconButton aria-label={`Remove step ${String(index + 1)}`} variant="quiet" onClick={() => { patch({ steps: draft.steps.filter((_, at) => at !== index) }) }}>
                                            <X aria-hidden />
                                        </IconButton>
                                    </div>
                                ))}
                                {errors.steps ? <p className="text-fault text-sm">{errors.steps}</p> : null}
                                <Button size="sm" onClick={() => { patch({ steps: [...draft.steps, { weight: String(Math.min(100, (wholeNumber(draft.steps.at(-1)?.weight ?? '0') ?? 0) + 25)), pause: '10' }] }) }}>
                                    Add a step
                                </Button>
                                <CanaryTimeline steps={draft.steps} />
                            </fieldset>
                        ) : null}

                        <Switch
                            checked={draft.autoRollback}
                            onCheckedChange={(next) => { patch({ autoRollback: next }) }}
                            label="Roll back automatically"
                            description="If health checks fail during the rollout, return to the last version that was healthy."
                        />
                    </div>
                )}
            </div>
        </FormSheet>
    )
}
