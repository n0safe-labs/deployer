'use client'

import { Button, Checkbox, Field, Switch, TextInput } from '@deployer/ui/dashboard'

import { all, describeCondition } from '../condition'
import { PREVIEW_EVENTS } from '../types'

import { ConditionBuilder, newMatch, OptionalConditionBuilder } from './condition-builder'
import { Card, ChoiceField, Hint, type Choice, type PolicyUpdater } from './fields'

import type { PreviewPolicy, TriggerRule } from '../types'

const ACTIONS: readonly Choice<TriggerRule['action']>[] = [
    { value: 'create', label: 'Create or update the preview' },
    { value: 'destroy', label: 'Tear the preview down' },
    { value: 'pause', label: 'Put the preview to sleep' },
]

function newId(): string {
    return `t-${Math.random().toString(36).slice(2, 8)}`
}

/** When a preview starts, stops or sleeps, what vetoes it, and whether a person approves first. */
export function TriggerEditor({ policy, onPolicy }: { policy: PreviewPolicy; onPolicy: PolicyUpdater }) {
    const setTrigger = (index: number, next: TriggerRule) => onPolicy((current) => ({ ...current, triggers: current.triggers.map((entry, position) => (position === index ? next : entry)) }))
    const removeTrigger = (index: number) => onPolicy((current) => ({ ...current, triggers: current.triggers.filter((_, position) => position !== index) }))
    const move = (index: number, by: -1 | 1) =>
        onPolicy((current) => {
            const target = index + by
            const a = current.triggers[index]
            const b = current.triggers[target]
            if (!a || !b) return current
            return { ...current, triggers: current.triggers.map((entry, position) => (position === index ? b : position === target ? a : entry)) }
        })
    return (
        <div className="space-y-6">
            <section aria-label="Triggers" className="space-y-3">
                <Hint>The first trigger that matches the event and its conditions decides what happens.</Hint>
                {policy.triggers.length === 0 ? <Hint>No trigger yet: nothing will start a preview.</Hint> : null}
                <ol className="space-y-3">
                    {policy.triggers.map((trigger, index) => (
                        <li key={trigger.id}>
                            <Card>
                                <div className="grid gap-3 sm:grid-cols-2">
                                    <Field label="Name">
                                        <TextInput value={trigger.name} onChange={(event) => setTrigger(index, { ...trigger, name: event.target.value })} />
                                    </Field>
                                    <ChoiceField label="Then" value={trigger.action} options={ACTIONS} onChange={(action) => setTrigger(index, { ...trigger, action })} />
                                </div>
                                <fieldset className="space-y-2">
                                    <legend className="text-sm font-medium">On these events</legend>
                                    <div className="grid gap-2 sm:grid-cols-2">
                                        {PREVIEW_EVENTS.map((event) => (
                                            <Checkbox
                                                key={event.value}
                                                label={event.label}
                                                checked={trigger.on.includes(event.value)}
                                                onCheckedChange={(on) =>
                                                    setTrigger(index, {
                                                        ...trigger,
                                                        on: PREVIEW_EVENTS.map((entry) => entry.value).filter((value) => (value === event.value ? on : trigger.on.includes(value))),
                                                    })
                                                }
                                            />
                                        ))}
                                    </div>
                                </fieldset>
                                <ConditionBuilder label="Only when" value={trigger.when} onChange={(when) => setTrigger(index, { ...trigger, when })} />
                                <div className="flex flex-wrap gap-2">
                                    <Button size="sm" variant="quiet" disabled={index === 0} onClick={() => move(index, -1)}>
                                        Move up
                                    </Button>
                                    <Button size="sm" variant="quiet" disabled={index === policy.triggers.length - 1} onClick={() => move(index, 1)}>
                                        Move down
                                    </Button>
                                    <Button size="sm" variant="quiet" onClick={() => removeTrigger(index)}>
                                        Remove trigger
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
                            triggers: [...current.triggers, { id: newId(), name: 'A pull request is opened', on: ['pr_opened'], when: { type: 'always' }, action: 'create' }],
                        }))
                    }
                >
                    Add a trigger
                </Button>
            </section>

            <section aria-label="Exclusion" className="space-y-3">
                <OptionalConditionBuilder
                    toggleLabel="Never start a preview when…"
                    toggleHint="A veto that wins over every trigger: drafts, forks, a no-preview label."
                    label="Skip the preview when"
                    value={policy.exclude}
                    onChange={(exclude) => onPolicy((current) => ({ ...current, exclude }))}
                />
                {policy.exclude ? <Hint>Right now: no preview when {describeCondition(policy.exclude)}.</Hint> : null}
            </section>

            <section aria-label="Approval" className="space-y-3">
                <Switch
                    checked={policy.approval.required}
                    onCheckedChange={(required) => onPolicy((current) => ({ ...current, approval: { ...current.approval, required } }))}
                    label="A person approves the first deployment"
                    description="Nothing is built until someone says yes."
                />
                {policy.approval.required ? (
                    <div className="space-y-3">
                        <Switch
                            checked={policy.approval.unless !== null}
                            onCheckedChange={(on) => onPolicy((current) => ({ ...current, approval: { ...current.approval, unless: on ? all(newMatch()) : null } }))}
                            label="Skip approval for some changes"
                            description="For example, authors on the platform team."
                        />
                        {policy.approval.unless ? (
                            <ConditionBuilder label="No approval needed when" value={policy.approval.unless} onChange={(unless) => onPolicy((current) => ({ ...current, approval: { ...current.approval, unless } }))} />
                        ) : null}
                    </div>
                ) : null}
            </section>
        </div>
    )
}
