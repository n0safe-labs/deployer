'use client'

import { Button, Field, Switch, TextInput } from '@deployer/ui/dashboard'

import { ConditionBuilder } from './condition-builder'
import { Card, ChoiceField, Hint, ListInput, NumberInput, type Choice, type PolicyUpdater } from './fields'
import { envChoices } from './labels'

import type { BaselineRule, EnvRef, InstanceMode, InstanceStrategy, PreviewPolicy } from '../types'

const MODES: readonly Choice<InstanceMode>[] = [
    { value: 'dedicated', label: 'Its own deployment for each change' },
    { value: 'slot', label: 'A fixed pool of shared slots' },
]

/** How the preview runs: its own deployment or a slot, when to skip it, replicas and sleep. */
export function InstanceEditor({ policy, onPolicy }: { policy: PreviewPolicy; onPolicy: PolicyUpdater }) {
    const instance = policy.instance
    const set = (patch: Partial<InstanceStrategy>) => onPolicy((current) => ({ ...current, instance: { ...current.instance, ...patch } }))
    return (
        <div className="space-y-4">
            <ChoiceField label="How it runs" value={instance.mode} options={MODES} onChange={(mode) => set({ mode })} />
            {instance.mode === 'slot' ? (
                <Field label="Slots" hint="One name per line. A change claims a free slot and gives it back when it ends.">
                    <ListInput mode="lines" mono placeholder={'qa-1\nqa-2'} value={instance.slots} onChange={(slots) => set({ slots })} />
                </Field>
            ) : null}
            <Switch
                checked={instance.skipWhenUnchanged}
                onCheckedChange={(skipWhenUnchanged) => set({ skipWhenUnchanged })}
                label="Skip the preview when the change does not touch this service"
                description="Everything else previewed with it uses the baseline version of this service. The cheapest way to preview a monorepo."
            />
            {instance.skipWhenUnchanged ? (
                <Field label="Files that count as touching this service" hint="One glob per line, such as apps/web/**. Leave empty to treat every change as touching it.">
                    <ListInput mode="lines" mono placeholder={'apps/web/**\npackages/ui/**'} value={instance.watchPaths} onChange={(watchPaths) => set({ watchPaths })} />
                </Field>
            ) : null}
            <div className="grid gap-4 sm:grid-cols-2">
                <Field label="Replicas">
                    <NumberInput min={1} value={instance.replicas} onChange={(replicas) => set({ replicas: replicas ?? 1 })} />
                </Field>
            </div>
            <Switch
                checked={instance.sleepAfterMinutes !== null}
                onCheckedChange={(on) => set({ sleepAfterMinutes: on ? 30 : null })}
                label="Put it to sleep when idle"
                description="It wakes on the next request."
            />
            {instance.sleepAfterMinutes !== null ? (
                <Field label="Idle minutes before it sleeps">
                    <NumberInput min={1} value={instance.sleepAfterMinutes} onChange={(sleepAfterMinutes) => set({ sleepAfterMinutes: sleepAfterMinutes ?? 30 })} />
                </Field>
            ) : null}
        </div>
    )
}

/** Which environment the preview is cut from: a default and ordered rules that override it. */
export function BaselineEditor({ policy, environments, onPolicy }: { policy: PreviewPolicy; environments: readonly EnvRef[]; onPolicy: PolicyUpdater }) {
    const options = envChoices(environments)
    const setRule = (index: number, next: BaselineRule) => onPolicy((current) => ({ ...current, baseline: current.baseline.map((entry, position) => (position === index ? next : entry)) }))
    const removeRule = (index: number) => onPolicy((current) => ({ ...current, baseline: current.baseline.filter((_, position) => position !== index) }))
    const move = (index: number, by: -1 | 1) =>
        onPolicy((current) => {
            const target = index + by
            const a = current.baseline[index]
            const b = current.baseline[target]
            if (!a || !b) return current
            return { ...current, baseline: current.baseline.map((entry, position) => (position === index ? b : position === target ? a : entry)) }
        })
    return (
        <div className="space-y-4">
            <Hint>The baseline is the environment a preview is cut from: its dependencies, and what “the baseline” means in the rules below.</Hint>
            {environments.length === 0 ? <Hint>This project has no environments yet, so there is nothing to cut a preview from.</Hint> : null}
            <ChoiceField
                label="Default baseline"
                value={policy.defaultBaselineId ?? ''}
                options={options}
                placeholder="Choose an environment"
                onChange={(defaultBaselineId) => onPolicy((current) => ({ ...current, defaultBaselineId }))}
            />
            <div className="space-y-3">
                <p className="text-sm font-medium">Exceptions, in order</p>
                {policy.baseline.length === 0 ? <Hint>No exceptions: every preview is cut from the default.</Hint> : null}
                <ol className="space-y-3">
                    {policy.baseline.map((rule, index) => (
                        <li key={index}>
                            <Card>
                                <div className="grid gap-3 sm:grid-cols-2">
                                    <Field label="Name">
                                        <TextInput value={rule.name} onChange={(event) => setRule(index, { ...rule, name: event.target.value })} />
                                    </Field>
                                    <ChoiceField label="Cut from" value={rule.environmentId} options={options} placeholder="Choose an environment" onChange={(environmentId) => setRule(index, { ...rule, environmentId })} />
                                </div>
                                <ConditionBuilder label="When" value={rule.when} onChange={(when) => setRule(index, { ...rule, when })} />
                                <div className="flex flex-wrap gap-2">
                                    <Button size="sm" variant="quiet" disabled={index === 0} onClick={() => move(index, -1)}>
                                        Move up
                                    </Button>
                                    <Button size="sm" variant="quiet" disabled={index === policy.baseline.length - 1} onClick={() => move(index, 1)}>
                                        Move down
                                    </Button>
                                    <Button size="sm" variant="quiet" onClick={() => removeRule(index)}>
                                        Remove exception
                                    </Button>
                                </div>
                            </Card>
                        </li>
                    ))}
                </ol>
                <Button
                    size="sm"
                    onClick={() =>
                        onPolicy((current) => ({
                            ...current,
                            baseline: [...current.baseline, { name: 'A different baseline', when: { type: 'always' }, environmentId: current.defaultBaselineId ?? environments[0]?.id ?? '' }],
                        }))
                    }
                >
                    Add an exception
                </Button>
            </div>
        </div>
    )
}
