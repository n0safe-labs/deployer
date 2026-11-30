'use client'

import { Badge, Button, Disclosure, Field, TextInput } from '@deployer/ui/dashboard'

import { ConditionBuilder } from './condition-builder'
import { Card, Hint, type PolicyUpdater } from './fields'
import { providesLines, resolutionSummary } from './labels'
import { ResolutionEditor } from './resolution-editor'

import type { DependencyPolicy, EnvRef, PreviewPolicy, PreviewState, Resolution, ResolutionRule, ServiceRef } from '../types'

const STARTER: Resolution = { kind: 'baseline', access: 'read-only', namespace: null }

function DependencyEditor({
    dependencyId,
    dependency,
    entry,
    environments,
    onChange,
    onRemove,
}: {
    dependencyId: string
    /** The service this is about; absent for `*` and for a rule left behind by a removed dependency. */
    dependency: ServiceRef | undefined
    entry: DependencyPolicy
    environments: readonly EnvRef[]
    onChange: (change: (current: DependencyPolicy) => DependencyPolicy) => void
    onRemove: (() => void) | null
}) {
    const everything = dependencyId === '*'
    const name = everything ? 'Every other dependency' : (dependency?.name ?? dependencyId)
    const setRule = (index: number, next: ResolutionRule) => onChange((current) => ({ ...current, rules: current.rules.map((rule, position) => (position === index ? next : rule)) }))
    const move = (index: number, by: -1 | 1) =>
        onChange((current) => {
            const target = index + by
            const a = current.rules[index]
            const b = current.rules[target]
            if (!a || !b) return current
            return { ...current, rules: current.rules.map((rule, position) => (position === index ? b : position === target ? a : rule)) }
        })
    return (
        <Disclosure
            title={name}
            meta={`${resolutionSummary(entry.otherwise, environments)}${entry.rules.length > 0 ? `, ${String(entry.rules.length)} ${entry.rules.length === 1 ? 'rule' : 'rules'}` : ''}`}
        >
            <div className="space-y-5">
                {dependency ? (
                    <div className="space-y-1">
                        <p className="text-sm font-medium">What {dependency.name} allows previews to do</p>
                        <ul className="text-muted-foreground list-disc pl-4 text-sm">
                            {providesLines(dependency.provides).map((line) => (
                                <li key={line}>{line}</li>
                            ))}
                        </ul>
                        <Hint>A rule can ask for more than this; the preview then gets the closest thing allowed, and says so.</Hint>
                    </div>
                ) : everything ? (
                    <Hint>Used for every dependency that has no rule of its own.</Hint>
                ) : (
                    <Hint>This service is not a dependency any more. You can remove the rule.</Hint>
                )}

                <div className="space-y-3">
                    <p className="text-sm font-medium">Rules, in order</p>
                    <Hint>The first rule whose condition holds decides. If none does, the default below applies.</Hint>
                    {entry.rules.length === 0 ? <Hint>No rules: the default applies to every preview.</Hint> : null}
                    <ol className="space-y-3">
                        {entry.rules.map((rule, index) => (
                            <li key={index}>
                                <Card>
                                    <Field label="Rule name">
                                        <TextInput value={rule.name} onChange={(event) => setRule(index, { ...rule, name: event.target.value })} />
                                    </Field>
                                    <ConditionBuilder label="When" value={rule.when} onChange={(when) => setRule(index, { ...rule, when })} />
                                    <ResolutionEditor label="Then use" value={rule.use} environments={environments} onChange={(use) => setRule(index, { ...rule, use })} />
                                    <div className="flex flex-wrap gap-2">
                                        <Button size="sm" variant="quiet" disabled={index === 0} onClick={() => move(index, -1)}>
                                            Move up
                                        </Button>
                                        <Button size="sm" variant="quiet" disabled={index === entry.rules.length - 1} onClick={() => move(index, 1)}>
                                            Move down
                                        </Button>
                                        <Button size="sm" variant="quiet" onClick={() => onChange((current) => ({ ...current, rules: current.rules.filter((_, position) => position !== index) }))}>
                                            Remove rule
                                        </Button>
                                    </div>
                                </Card>
                            </li>
                        ))}
                    </ol>
                    <Button size="sm" onClick={() => onChange((current) => ({ ...current, rules: [...current.rules, { name: 'A special case', when: { type: 'always' }, use: current.otherwise }] }))}>
                        Add a rule
                    </Button>
                </div>

                <Card>
                    <ResolutionEditor label="Otherwise use" value={entry.otherwise} environments={environments} onChange={(otherwise) => onChange((current) => ({ ...current, otherwise }))} />
                </Card>

                {onRemove ? (
                    <Button size="sm" variant="quiet" onClick={onRemove}>
                        {everything ? 'Remove the default for other dependencies' : 'Remove the rules for this dependency'}
                    </Button>
                ) : null}
            </div>
        </Disclosure>
    )
}

/**
 * How each dependency of the service is wired in a preview. One block per dependency, then one
 * for every other; each carries the limits the dependency itself puts on previews.
 */
export function DependenciesEditor({ service, state, policy, onPolicy }: { service: ServiceRef; state: PreviewState; policy: PreviewPolicy; onPolicy: PolicyUpdater }) {
    const fallback = policy.dependencies.find((entry) => entry.dependencyId === '*')?.otherwise ?? STARTER
    const entries = new Map(policy.dependencies.map((entry) => [entry.dependencyId, entry]))
    const ids = [...service.dependsOn, '*', ...policy.dependencies.map((entry) => entry.dependencyId).filter((id) => id !== '*' && !service.dependsOn.includes(id))]

    const change = (dependencyId: string, apply: (current: DependencyPolicy) => DependencyPolicy) =>
        onPolicy((current) => ({
            ...current,
            dependencies: current.dependencies.some((entry) => entry.dependencyId === dependencyId)
                ? current.dependencies.map((entry) => (entry.dependencyId === dependencyId ? apply(entry) : entry))
                : [...current.dependencies, apply({ dependencyId, rules: [], otherwise: fallback })],
        }))
    const remove = (dependencyId: string) => onPolicy((current) => ({ ...current, dependencies: current.dependencies.filter((entry) => entry.dependencyId !== dependencyId) }))

    return (
        <div className="space-y-3">
            {service.dependsOn.length === 0 ? <Hint>{service.name} does not depend on another service, so there is nothing to wire.</Hint> : null}
            {ids.map((id) => {
                const entry = entries.get(id)
                const dependency = state.services.find((candidate) => candidate.id === id)
                if (entry) {
                    return (
                        <DependencyEditor
                            key={id}
                            dependencyId={id}
                            dependency={dependency}
                            entry={entry}
                            environments={state.environments}
                            onChange={(apply) => change(id, apply)}
                            onRemove={id === '*' || !service.dependsOn.includes(id) ? () => remove(id) : null}
                        />
                    )
                }
                if (id === '*') {
                    return (
                        <div key={id} className="border-border flex flex-wrap items-center justify-between gap-2 rounded-lg border border-dashed p-3">
                            <span className="text-sm">Other dependencies use the baseline, read only.</span>
                            <Button size="sm" onClick={() => change('*', (current) => current)}>
                                Write a default
                            </Button>
                        </div>
                    )
                }
                return (
                    <div key={id} className="border-border flex flex-wrap items-center justify-between gap-2 rounded-lg border p-3">
                        <div className="flex flex-wrap items-center gap-2">
                            <span className="text-sm font-medium">{dependency?.name ?? id}</span>
                            <Badge>Uses the default</Badge>
                        </div>
                        <Button size="sm" onClick={() => change(id, (current) => current)}>
                            Write rules for {dependency?.name ?? id}
                        </Button>
                    </div>
                )
            })}
        </div>
    )
}
