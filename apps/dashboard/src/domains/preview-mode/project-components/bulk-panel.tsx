'use client'

import { useMemo, useState } from 'react'

import { Button, ConfirmDialog, Field, notify, Select, TextInput, type SelectOption } from '@deployer/ui/dashboard'

import { all, describeCondition, when } from '../condition'
import { matchingDeployments, repointWhere, type RepointFilter } from '../plan'
import { ALWAYS, type Condition, type PreviewState } from '../types'

import { ResolutionFields } from './resolution-fields'
import { ACTOR, connectedTo, draftProblem, emptyDraft, groupOf, serviceName, simulateRepoint, toResolution, type Draft } from './wiring-model'

import type { Apply } from './preview-dialogs'

/**
 * Move one dependency of many previews at once: "every preview whose author is grace should use
 * the stub". The condition is written with the fields below (there is no condition builder in this
 * screen yet), the dry run lists exactly the previews that would move and what each would end up
 * connected to, and nothing happens until it is confirmed.
 */

function conditionFrom(author: string, label: string, branch: string): Condition {
    const parts: Condition[] = []
    if (author.trim() !== '') parts.push(when('author', 'is', author.trim()))
    if (label.trim() !== '') parts.push(when('label', 'is', label.trim()))
    if (branch.trim() !== '') parts.push(when('branch', 'glob', branch.trim()))
    if (parts.length === 0) return ALWAYS
    return all(...parts)
}

export function BulkRepointPanel({ state, apply }: { state: PreviewState; apply: Apply }) {
    const [serviceId, setServiceId] = useState('*')
    const [dependencyChoice, setDependencyChoice] = useState('')
    const [author, setAuthor] = useState('')
    const [label, setLabel] = useState('')
    const [branch, setBranch] = useState('')
    const [draft, setDraft] = useState<Draft>(() => emptyDraft(state.environments[0]?.id ?? ''))
    const [confirming, setConfirming] = useState(false)

    const previewed = useMemo(() => [...new Set(state.deployments.map((deployment) => deployment.serviceId))], [state.deployments])

    const serviceOptions: SelectOption[] = [{ value: '*', label: 'Any previewed service' }, ...previewed.map((id) => ({ value: id, label: serviceName(state, id) }))]

    const dependencyIds = useMemo(() => {
        const sources = serviceId === '*' ? previewed : [serviceId]
        const ids = new Set<string>()
        for (const id of sources) for (const dependency of state.services.find((service) => service.id === id)?.dependsOn ?? []) ids.add(dependency)
        return [...ids]
    }, [serviceId, previewed, state.services])
    const dependencyOptions: SelectOption[] = dependencyIds.map((id) => ({ value: id, label: serviceName(state, id) }))
    const dependencyId = dependencyIds.includes(dependencyChoice) ? dependencyChoice : ''

    const condition = conditionFrom(author, label, branch)
    const filter: RepointFilter = { serviceId, dependencyId, when: condition }
    const problem = draftProblem(draft)
    const resolution = useMemo(() => toResolution(draft), [draft])

    const dryRun = useMemo(() => {
        if (dependencyId === '') return []
        return matchingDeployments(state, { serviceId, dependencyId, when: conditionFrom(author, label, branch) }).map((deployment) => {
            const outcome = simulateRepoint(state, deployment.id, dependencyId, resolution)
            return { deployment, outcome }
        })
    }, [state, serviceId, dependencyId, author, label, branch, resolution])

    const count = dryRun.length
    const dependency = state.services.find((service) => service.id === dependencyId)
    const canRun = dependencyId !== '' && problem === undefined && count > 0

    const run = () => {
        apply((current) => repointWhere(current, filter, resolution, ACTOR).state)
        notify.success(`${String(count)} ${count === 1 ? 'preview' : 'previews'} repointed`, 'Each one is pinned until you unpin it.')
    }

    return (
        <details className="bg-card border-border rounded-lg border">
            <summary className="font-display flex min-h-12 cursor-pointer items-center px-4 py-2 text-xl leading-[26px] font-semibold">Repoint many previews at once</summary>
            <div className="border-border space-y-6 border-t p-4">
                <p className="text-muted-foreground max-w-prose">Pick the previews by what they are, choose where one dependency should come from, check the list, then run it. Every preview you move is pinned.</p>

                <div className="grid gap-4 sm:grid-cols-2">
                    <Field label="Previews of">
                        <Select value={serviceId} onValueChange={setServiceId} options={serviceOptions} />
                    </Field>
                    <Field label="Dependency to repoint">
                        <Select value={dependencyId} onValueChange={setDependencyChoice} options={dependencyOptions} placeholder="Choose a dependency" disabled={dependencyOptions.length === 0} />
                    </Field>
                </div>

                <fieldset className="space-y-3">
                    <legend className="text-sm font-medium">Only when</legend>
                    <p className="text-muted-foreground text-sm">Leave a field empty to ignore it. All the fields you fill must hold.</p>
                    <div className="grid gap-4 sm:grid-cols-3">
                        <Field label="Author is">
                            <TextInput
                                value={author}
                                onChange={(event) => {
                                    setAuthor(event.target.value)
                                }}
                                autoComplete="off"
                            />
                        </Field>
                        <Field label="A label is">
                            <TextInput
                                value={label}
                                onChange={(event) => {
                                    setLabel(event.target.value)
                                }}
                                autoComplete="off"
                            />
                        </Field>
                        <Field label="Branch matches" hint="For example feature/*">
                            <TextInput
                                mono
                                value={branch}
                                onChange={(event) => {
                                    setBranch(event.target.value)
                                }}
                                autoComplete="off"
                            />
                        </Field>
                    </div>
                </fieldset>

                <ResolutionFields draft={draft} onChange={setDraft} state={state} dependency={dependency} />

                <section aria-labelledby="bulk-dry-run" className="space-y-2">
                    <h3 id="bulk-dry-run" className="font-display text-lg leading-6 font-semibold">
                        Dry run
                    </h3>
                    {dependencyId === '' ? (
                        <p className="text-muted-foreground text-sm">Choose a dependency to see which previews would move.</p>
                    ) : count === 0 ? (
                        <p className="text-muted-foreground text-sm">{`No preview matches ${describeCondition(condition)}.`}</p>
                    ) : (
                        <>
                            <p className="text-muted-foreground text-sm">{`${String(count)} ${count === 1 ? 'preview matches' : 'previews match'} ${describeCondition(condition)}.`}</p>
                            <ul className="divide-border border-border max-h-72 divide-y overflow-y-auto rounded-lg border">
                                {dryRun.map(({ deployment, outcome }) => (
                                    <li key={deployment.id} className="space-y-0.5 px-3 py-2 text-sm">
                                        <p className="font-medium">
                                            {serviceName(state, deployment.serviceId)}
                                            <span className="text-muted-foreground font-normal">{`, ${groupOf(state, deployment)?.label ?? deployment.ref.branch}`}</span>
                                        </p>
                                        <p className="text-muted-foreground">
                                            {outcome.before ? connectedTo(outcome.before.resolved, state) : 'Not connected'} <span aria-hidden>to</span>
                                            <span className="sr-only"> would change to </span> <span className="text-foreground">{outcome.after ? connectedTo(outcome.after.resolved, outcome.state) : 'Not connected'}</span>
                                            {outcome.after?.health === 'missing' ? <span className="text-fault">{' (refused by the dependency)'}</span> : null}
                                        </p>
                                    </li>
                                ))}
                            </ul>
                        </>
                    )}
                    {problem === undefined ? null : <p className="text-sm">{problem}</p>}
                </section>

                <div>
                    <Button
                        type="button"
                        variant="primary"
                        disabled={!canRun}
                        onClick={() => {
                            setConfirming(true)
                        }}
                    >
                        {count > 0 ? `Repoint ${String(count)} ${count === 1 ? 'preview' : 'previews'}` : 'Repoint previews'}
                    </Button>
                </div>
            </div>

            <ConfirmDialog
                open={confirming}
                onOpenChange={setConfirming}
                title={`Repoint ${String(count)} ${count === 1 ? 'preview' : 'previews'}?`}
                consequence={`${dependency?.name ?? 'The dependency'} is repointed on each of them and pinned. A dependency can still allow less than you ask for, as the dry run shows.`}
                confirmLabel="Repoint now"
                destructive={false}
                onConfirm={run}
            />
        </details>
    )
}
