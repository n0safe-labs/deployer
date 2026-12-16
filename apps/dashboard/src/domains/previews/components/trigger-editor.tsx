'use client'

import { Button, Checkbox, Field, TextInput } from '@deployer/ui/dashboard'

import { describeCondition, validateCondition } from '../core/condition'
import { PREVIEW_EVENTS } from '../core/types'

import { ConditionBuilder } from './condition-builder'
import { Card, ChoiceField, Hint, type Choice } from './fields'

import type { PreviewEvent, TriggerRule } from '../core/types'

const ACTIONS: readonly Choice<TriggerRule['action']>[] = [
    { value: 'create', label: 'Create or update the preview' },
    { value: 'destroy', label: 'Tear the preview down' },
    { value: 'pause', label: 'Put the preview to sleep' },
]

function newId(): string {
    return `t-${Math.random().toString(36).slice(2, 10)}`
}

/** Problems in one rule, in words; empty when it can be saved. */
export function triggerRuleProblems(rule: TriggerRule): string[] {
    const problems: string[] = []
    if (rule.name.trim() === '') problems.push('Give the rule a name.')
    if (rule.on.length === 0) problems.push('Choose at least one event.')
    problems.push(...validateCondition(rule.when))
    return problems
}

/** When a preview starts, stops or sleeps: the events and the condition that has to hold. */
export function TriggerEditor({
    rules,
    onChange,
    disabled = false,
}: {
    rules: readonly TriggerRule[]
    onChange: (rules: TriggerRule[]) => void
    disabled?: boolean
}) {
    const setRule = (index: number, next: TriggerRule) => {
        onChange(
            rules.map((entry, position) => (position === index ? next : entry))
        )
    }
    const removeRule = (index: number) => {
        onChange(rules.filter((_, position) => position !== index))
    }
    const move = (index: number, by: -1 | 1) => {
        const target = index + by
        const a = rules[index]
        const b = rules[target]
        if (a === undefined || b === undefined) return
        onChange(
            rules.map((entry, position) =>
                position === index ? b : position === target ? a : entry
            )
        )
    }
    return (
        <fieldset
            disabled={disabled}
            className="m-0 min-w-0 space-y-3 border-0 p-0"
        >
            <Hint>
                The first rule that matches the event and its condition decides
                what happens. Rules are evaluated from the top down. Conditions
                can match the title, author, author team, labels, changed file
                paths and comments in addition to the branch and PR flags.
            </Hint>
            {rules.length === 0 ? (
                <Hint>No trigger yet: nothing will start a preview.</Hint>
            ) : null}
            <ol className="space-y-3">
                {rules.map((rule, index) => {
                    const problems = triggerRuleProblems(rule)
                    return (
                        <li key={rule.id}>
                            <Card>
                                <div className="grid gap-3 sm:grid-cols-2">
                                    <Field
                                        label="Name"
                                        hint="Shown in the simulator and in every explanation."
                                    >
                                        <TextInput
                                            value={rule.name}
                                            disabled={disabled}
                                            onChange={(event) => {
                                                setRule(index, {
                                                    ...rule,
                                                    name: event.target.value,
                                                })
                                            }}
                                        />
                                    </Field>
                                    <ChoiceField
                                        label="Then"
                                        value={rule.action}
                                        options={ACTIONS}
                                        onChange={(action) => {
                                            setRule(index, { ...rule, action })
                                        }}
                                    />
                                </div>
                                <fieldset
                                    className="space-y-2"
                                    disabled={disabled}
                                >
                                    <legend className="text-sm font-medium">
                                        On these events
                                    </legend>
                                    <div className="grid gap-2 sm:grid-cols-2">
                                        {PREVIEW_EVENTS.map((event) => (
                                            <Checkbox
                                                key={event.value}
                                                label={event.label}
                                                checked={rule.on.includes(
                                                    event.value
                                                )}
                                                disabled={disabled}
                                                onCheckedChange={(on) => {
                                                    setRule(index, {
                                                        ...rule,
                                                        on: PREVIEW_EVENTS.map(
                                                            (entry) =>
                                                                entry.value
                                                        ).filter(
                                                            (
                                                                value: PreviewEvent
                                                            ) =>
                                                                value ===
                                                                event.value
                                                                    ? on
                                                                    : rule.on.includes(
                                                                          value
                                                                      )
                                                        ),
                                                    })
                                                }}
                                            />
                                        ))}
                                    </div>
                                </fieldset>
                                <ConditionBuilder
                                    label="Only when"
                                    hint={
                                        rule.when.type === 'always'
                                            ? undefined
                                            : `Reads as: ${describeCondition(rule.when)}.`
                                    }
                                    value={rule.when}
                                    onChange={(when) => {
                                        setRule(index, { ...rule, when })
                                    }}
                                />
                                {problems.length > 0 ? (
                                    <ul className="text-fault list-disc pl-4 text-sm">
                                        {problems.map((problem, position) => (
                                            <li key={position}>{problem}</li>
                                        ))}
                                    </ul>
                                ) : null}
                                <div className="flex flex-wrap gap-2">
                                    <Button
                                        size="sm"
                                        variant="quiet"
                                        disabled={disabled || index === 0}
                                        onClick={() => {
                                            move(index, -1)
                                        }}
                                    >
                                        Move up
                                    </Button>
                                    <Button
                                        size="sm"
                                        variant="quiet"
                                        disabled={
                                            disabled ||
                                            index === rules.length - 1
                                        }
                                        onClick={() => {
                                            move(index, 1)
                                        }}
                                    >
                                        Move down
                                    </Button>
                                    <Button
                                        size="sm"
                                        variant="quiet"
                                        disabled={disabled}
                                        onClick={() => {
                                            removeRule(index)
                                        }}
                                    >
                                        Remove rule
                                    </Button>
                                </div>
                            </Card>
                        </li>
                    )
                })}
            </ol>
            <Button
                size="sm"
                disabled={disabled}
                onClick={() => {
                    onChange([
                        ...rules,
                        {
                            id: newId(),
                            name: 'A pull request is opened',
                            on: ['pr_opened'],
                            when: { type: 'always' },
                            action: 'create',
                        },
                    ])
                }}
            >
                Add a trigger rule
            </Button>
        </fieldset>
    )
}
