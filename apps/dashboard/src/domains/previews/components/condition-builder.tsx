'use client'

import { useId, type ReactNode } from 'react'

import {
    Button,
    Checkbox,
    InlineAlert,
    SegmentedControl,
    Switch,
    TextInput,
} from '@deployer/ui/dashboard'

import {
    all,
    describeCondition,
    isBooleanField,
    isListField,
    not,
    validateCondition,
} from '../core/condition'
import { PREVIEW_EVENTS } from '../core/types'

import { ChoiceSelect, ListInput, type Choice } from './fields'

import type {
    Condition,
    ConditionField,
    ConditionOp,
    PreviewEvent,
} from '../core/types'

/**
 * Build a condition without typing code: groups ("all of" / "any of"), "not", and rows of
 * field, operator and value. The sentence it reads as is shown underneath, live, so the person
 * sees what the rule means rather than how it is stored.
 */

type MatchNode = Extract<Condition, { type: 'match' }>
type GroupNode = Extract<Condition, { type: 'all' | 'any' }>

const FIELD_CHOICES: readonly Choice<ConditionField>[] = [
    { value: 'event', label: 'Event' },
    { value: 'branch', label: 'Branch' },
    { value: 'baseBranch', label: 'Target branch' },
    { value: 'label', label: 'Label' },
    { value: 'author', label: 'Author' },
    { value: 'team', label: 'Author’s team' },
    { value: 'path', label: 'Changed file' },
    { value: 'title', label: 'Title' },
    { value: 'draft', label: 'Draft' },
    { value: 'fork', label: 'From a fork' },
    { value: 'comment', label: 'Comment' },
]

const FIELD_PLACEHOLDER: Partial<Record<ConditionField, string>> = {
    label: 'preview',
    labels: 'preview',
    author: 'grace',
    team: 'payments',
    teams: 'payments',
    path: 'apps/api/**',
    paths: 'apps/api/**',
    title: 'checkout',
    comment: '/preview',
    comments: '/preview',
}

const OP_LABEL: Record<ConditionOp, string> = {
    is: 'is',
    is_not: 'is not',
    in: 'is one of',
    glob: 'matches (glob)',
    regex: 'matches (pattern)',
    contains: 'contains',
    exists: 'is set',
}

function opsFor(field: ConditionField): ConditionOp[] {
    if (isBooleanField(field)) return ['is']
    if (field === 'event') return ['is', 'is_not', 'in']
    return ['is', 'is_not', 'in', 'contains', 'glob', 'regex', 'exists']
}

function opChoices(field: ConditionField): Choice<ConditionOp>[] {
    return opsFor(field).map((op) => ({ value: op, label: OP_LABEL[op] }))
}

const EVENT_CHOICES: readonly Choice<PreviewEvent>[] = PREVIEW_EVENTS.map(
    (entry) => ({ value: entry.value, label: entry.label })
)

const YES_NO: readonly Choice<'yes' | 'no'>[] = [
    { value: 'yes', label: 'Yes' },
    { value: 'no', label: 'No' },
]

/** A new row: filled in by the person; the validation message asks for the value until then. */
export function newMatch(): Condition {
    return { type: 'match', field: 'branch', op: 'glob', value: '' }
}

function asList(value: MatchNode['value']): string[] {
    if (Array.isArray(value)) return value
    return typeof value === 'string' && value !== '' ? [value] : []
}

function asText(value: MatchNode['value']): string {
    if (Array.isArray(value)) return value[0] ?? ''
    return typeof value === 'string' ? value : ''
}

function changeField(node: MatchNode, field: ConditionField): MatchNode {
    if (isBooleanField(field))
        return { type: 'match', field, op: 'is', value: true }
    if (field === 'event')
        return { type: 'match', field, op: 'is', value: 'pr_opened' }
    const previousWasSpecial =
        isBooleanField(node.field) || node.field === 'event'
    const op = opsFor(field).includes(node.op) ? node.op : 'is'
    return {
        type: 'match',
        field,
        op,
        value: previousWasSpecial ? '' : node.value,
    }
}

function changeOp(node: MatchNode, op: ConditionOp): MatchNode {
    if (op === 'in') return { ...node, op, value: asList(node.value) }
    if (op === 'exists') return { ...node, op, value: '' }
    return {
        ...node,
        op,
        value:
            node.field === 'event' && asText(node.value) === ''
                ? 'pr_opened'
                : asText(node.value),
    }
}

const PLACEHOLDER: Record<ConditionOp, string> = {
    is: 'main',
    is_not: 'main',
    in: 'a, b, c',
    glob: 'feature/*',
    regex: '^release-',
    contains: 'text',
    exists: '',
}

function MatchRow({
    node,
    onChange,
}: {
    node: MatchNode
    onChange: (next: Condition) => void
}) {
    const boolean = isBooleanField(node.field)
    const eventList = node.field === 'event' && node.op === 'in'
    return (
        <div className="flex min-w-0 flex-1 flex-wrap items-center gap-2">
            <ChoiceSelect
                aria-label="Field"
                className="w-40"
                value={node.field}
                options={FIELD_CHOICES}
                onChange={(field) => {
                    onChange(changeField(node, field))
                }}
            />
            {boolean ? (
                <ChoiceSelect
                    aria-label="Value"
                    className="w-28"
                    value={node.value === true ? 'yes' : 'no'}
                    options={YES_NO}
                    onChange={(next) => {
                        onChange({ ...node, op: 'is', value: next === 'yes' })
                    }}
                />
            ) : (
                <>
                    <ChoiceSelect
                        aria-label="Operator"
                        className="w-40"
                        value={node.op}
                        options={opChoices(node.field)}
                        onChange={(op) => {
                            onChange(changeOp(node, op))
                        }}
                    />
                    {node.op === 'exists' ? null : node.field === 'event' &&
                      !eventList ? (
                        <ChoiceSelect
                            aria-label="Event"
                            className="w-56"
                            value={
                                EVENT_CHOICES.find(
                                    (entry) => entry.value === node.value
                                )?.value ?? ''
                            }
                            options={EVENT_CHOICES}
                            onChange={(event) => {
                                onChange({ ...node, value: event })
                            }}
                        />
                    ) : eventList ? null : node.op === 'in' ? (
                        <div className="min-w-40 flex-1">
                            <ListInput
                                mode="commas"
                                aria-label="Values, separated by commas"
                                placeholder={PLACEHOLDER.in}
                                value={asList(node.value)}
                                onChange={(list) => {
                                    onChange({ ...node, value: list })
                                }}
                            />
                        </div>
                    ) : (
                        <TextInput
                            aria-label="Value"
                            className="min-w-40 flex-1"
                            mono={node.op === 'glob' || node.op === 'regex'}
                            placeholder={
                                FIELD_PLACEHOLDER[node.field] ??
                                PLACEHOLDER[node.op]
                            }
                            value={asText(node.value)}
                            onChange={(event) => {
                                onChange({ ...node, value: event.target.value })
                            }}
                        />
                    )}
                    {isListField(node.field) && node.op !== 'exists' ? (
                        <p className="text-muted-foreground basis-full text-xs">
                            Matches any entry; “is not” means none of the
                            entries match.
                        </p>
                    ) : null}
                </>
            )}
            {eventList ? (
                <div
                    role="group"
                    aria-label="Events"
                    className="grid basis-full gap-2 sm:grid-cols-2"
                >
                    {EVENT_CHOICES.map((entry) => {
                        const chosen = asList(node.value)
                        return (
                            <Checkbox
                                key={entry.value}
                                label={entry.label}
                                checked={chosen.includes(entry.value)}
                                onCheckedChange={(on) => {
                                    onChange({
                                        ...node,
                                        value: EVENT_CHOICES.map(
                                            (item) => item.value
                                        ).filter((value) =>
                                            value === entry.value
                                                ? on
                                                : chosen.includes(value)
                                        ),
                                    })
                                }}
                            />
                        )
                    })}
                </div>
            ) : null}
        </div>
    )
}

function NodeEditor({
    node,
    onChange,
    onRemove,
}: {
    node: Condition
    onChange: (next: Condition) => void
    onRemove?: () => void
}) {
    const negated = node.type === 'not'
    const inner: Condition = node.type === 'not' ? node.of : node
    const setInner = (next: Condition) => {
        onChange(negated ? not(next) : next)
    }

    const actions: ReactNode = (
        <div className="flex shrink-0 items-center gap-1">
            <Button
                size="sm"
                variant={negated ? 'secondary' : 'quiet'}
                aria-pressed={negated}
                onClick={() => {
                    onChange(negated ? inner : not(inner))
                }}
            >
                Not
            </Button>
            {onRemove ? (
                <Button size="sm" variant="quiet" onClick={onRemove}>
                    Remove
                </Button>
            ) : null}
        </div>
    )

    if (inner.type === 'match') {
        return (
            <div className="flex flex-wrap items-start gap-2">
                {negated ? (
                    <span className="pt-1.5 text-sm font-medium">Not</span>
                ) : null}
                <MatchRow node={inner} onChange={setInner} />
                {actions}
            </div>
        )
    }

    if (inner.type === 'always') {
        return (
            <div className="flex flex-wrap items-center gap-2">
                <span className="text-sm">Always</span>
                {actions}
            </div>
        )
    }

    if (inner.type === 'not') {
        // A double negation: show the inner one and keep the outer in place.
        return (
            <NodeEditor
                node={inner}
                onChange={(next) => {
                    onChange(not(next))
                }}
                {...(onRemove ? { onRemove } : {})}
            />
        )
    }

    return (
        <GroupEditor
            group={inner}
            negated={negated}
            onChange={setInner}
            actions={actions}
        />
    )
}

function GroupEditor({
    group,
    negated,
    onChange,
    actions,
}: {
    group: GroupNode
    negated: boolean
    onChange: (next: Condition) => void
    actions: ReactNode
}) {
    const setChild = (index: number, next: Condition) => {
        onChange({
            ...group,
            of: group.of.map((child, position) =>
                position === index ? next : child
            ),
        })
    }
    const removeChild = (index: number) => {
        onChange({
            ...group,
            of: group.of.filter((_, position) => position !== index),
        })
    }
    const add = (child: Condition) => {
        onChange({ ...group, of: [...group.of, child] })
    }
    return (
        <div className="border-border space-y-2 rounded-lg border p-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2">
                    {negated ? (
                        <span className="text-sm font-medium">Not</span>
                    ) : null}
                    <SegmentedControl
                        size="sm"
                        aria-label="How the conditions combine"
                        value={group.type}
                        onValueChange={(value) => {
                            onChange({
                                type: value === 'any' ? 'any' : 'all',
                                of: group.of,
                            })
                        }}
                        options={[
                            { value: 'all', label: 'All of these' },
                            { value: 'any', label: 'Any of these' },
                        ]}
                    />
                </div>
                {actions}
            </div>
            {group.of.length === 0 ? (
                <p className="text-muted-foreground text-sm">
                    Nothing here yet: this group always holds.
                </p>
            ) : null}
            <ul className="space-y-2">
                {group.of.map((child, index) => (
                    <li key={index} className="border-border border-l-2 pl-2">
                        <NodeEditor
                            node={child}
                            onChange={(next) => {
                                setChild(index, next)
                            }}
                            onRemove={() => {
                                removeChild(index)
                            }}
                        />
                    </li>
                ))}
            </ul>
            <div className="flex flex-wrap gap-2">
                <Button
                    size="sm"
                    onClick={() => {
                        add(newMatch())
                    }}
                >
                    Add a condition
                </Button>
                <Button
                    size="sm"
                    variant="quiet"
                    onClick={() => {
                        add(all(newMatch()))
                    }}
                >
                    Add a group
                </Button>
            </div>
        </div>
    )
}

/**
 * The condition editor. `value` is always a full condition: "always" shows as an empty state with
 * one button; everything else is a tree of groups and rows.
 */
export function ConditionBuilder({
    label,
    hint,
    value,
    onChange,
}: {
    label: string
    hint?: ReactNode
    value: Condition
    onChange: (next: Condition) => void
}) {
    const labelId = useId()
    const problems = validateCondition(value)
    return (
        <div role="group" aria-labelledby={labelId} className="space-y-2">
            <p id={labelId} className="text-sm font-medium">
                {label}
            </p>
            {hint ? (
                <p className="text-muted-foreground text-sm">{hint}</p>
            ) : null}
            {value.type === 'always' ? (
                <div className="border-border flex flex-wrap items-center justify-between gap-2 rounded-lg border border-dashed p-2">
                    <span className="text-sm">Always: no conditions.</span>
                    <Button
                        size="sm"
                        onClick={() => {
                            onChange(all(newMatch()))
                        }}
                    >
                        Add a condition
                    </Button>
                </div>
            ) : (
                <NodeEditor node={value} onChange={onChange} />
            )}
            <p className="text-sm" aria-live="polite">
                <span className="text-muted-foreground">Reads as: </span>
                {describeCondition(value)}.
            </p>
            {value.type !== 'always' ? (
                <Button
                    size="sm"
                    variant="quiet"
                    onClick={() => {
                        onChange({ type: 'always' })
                    }}
                >
                    Clear all conditions
                </Button>
            ) : null}
            {problems.length > 0 ? (
                <InlineAlert tone="warn" title="Finish this condition">
                    <ul className="list-disc pl-4">
                        {problems.map((problem, index) => (
                            <li key={index}>{problem}</li>
                        ))}
                    </ul>
                </InlineAlert>
            ) : null}
        </div>
    )
}

/** A condition that can be switched off entirely (`null`), such as an exclusion. */
export function OptionalConditionBuilder({
    toggleLabel,
    toggleHint,
    label,
    value,
    onChange,
}: {
    toggleLabel: string
    toggleHint?: ReactNode
    label: string
    value: Condition | null
    onChange: (next: Condition | null) => void
}) {
    return (
        <div className="space-y-3">
            <Switch
                checked={value !== null}
                onCheckedChange={(on) => {
                    onChange(on ? all(newMatch()) : null)
                }}
                label={toggleLabel}
                description={toggleHint}
            />
            {value !== null ? (
                <ConditionBuilder
                    label={label}
                    value={value}
                    onChange={onChange}
                />
            ) : null}
        </div>
    )
}
