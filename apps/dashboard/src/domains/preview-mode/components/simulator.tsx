'use client'

import { useState } from 'react'

import { Badge, Button, Checkbox, EmptyState, Field, notify, StatusMark, TextInput, type Tone } from '@deployer/ui/dashboard'

import { contextFor } from '../demo'
import { applyPlan, planEvent, type ApplyOptions } from '../plan'
import { summarizeResolved } from '../resolve'
import { PREVIEW_EVENTS } from '../types'

import { ChoiceField, Hint, ListInput, NumberInput, type Choice } from './fields'
import { envName } from './labels'

import type { PlannedPreview, PreviewContext, PreviewDeployment, PreviewEvent, PreviewState, Wiring, WiringHealth } from '../types'

/**
 * Describe a pull request and see what the policies would do with it, before anything runs.
 * The plan is applied to a throwaway copy of the state to show the wiring each new preview would
 * get; only "Run it for real" touches the store.
 */

const EVENT_CHOICES: readonly Choice<PreviewEvent>[] = PREVIEW_EVENTS.map((entry) => ({ value: entry.value, label: entry.label }))

interface Form {
    event: PreviewEvent
    branch: string
    baseBranch: string
    title: string
    prNumber: number | null
    author: string
    teams: string[]
    labels: string[]
    changedPaths: string[]
    comment: string
    draft: boolean
    fork: boolean
}

function initialForm(): Form {
    const base = contextFor()
    return {
        event: base.event,
        branch: base.branch,
        baseBranch: base.baseBranch ?? '',
        title: base.title,
        prNumber: base.prNumber,
        author: base.author,
        teams: base.teams,
        labels: base.labels,
        changedPaths: base.changedPaths,
        comment: '',
        draft: base.draft,
        fork: base.fork,
    }
}

function toContext(form: Form): PreviewContext {
    return contextFor({
        event: form.event,
        branch: form.branch.trim() === '' ? 'feature/example' : form.branch.trim(),
        baseBranch: form.baseBranch.trim() === '' ? null : form.baseBranch.trim(),
        title: form.title,
        prNumber: form.prNumber,
        author: form.author,
        teams: form.teams,
        labels: form.labels,
        changedPaths: form.changedPaths,
        comment: form.event === 'comment' ? form.comment : null,
        draft: form.draft,
        fork: form.fork,
        now: new Date().toISOString(),
    })
}

const ACTION_WORDS: Record<PlannedPreview['action'], { tone: Tone; word: string }> = {
    create: { tone: 'motion', word: 'Will be created' },
    update: { tone: 'motion', word: 'Will be updated' },
    destroy: { tone: 'idle', word: 'Will be torn down' },
    pause: { tone: 'idle', word: 'Will go to sleep' },
    skip: { tone: 'idle', word: 'Skipped' },
    blocked: { tone: 'fault', word: 'Blocked' },
}

const HEALTH_WORDS: Record<WiringHealth, { tone: Tone; word: string }> = {
    ok: { tone: 'live', word: 'Wired' },
    degraded: { tone: 'idle', word: 'Wired, with less than asked' },
    missing: { tone: 'fault', word: 'Not wired' },
}

interface Run {
    ctx: PreviewContext
    plan: PlannedPreview[]
    /** The state after the plan, on a copy. */
    after: PreviewState
    before: PreviewState
}

/** The deployment a create or update produced, found in the throwaway state. */
function resultingDeployment(run: Run, planned: PlannedPreview): PreviewDeployment | undefined {
    const known = new Set(run.before.deployments.map((deployment) => deployment.id))
    const candidates = run.after.deployments.filter((deployment) => deployment.serviceId === planned.serviceId)
    return (
        candidates.find((deployment) => !known.has(deployment.id)) ??
        candidates.find((deployment) => deployment.ref.branch === run.ctx.branch && deployment.ref.prNumber === run.ctx.prNumber)
    )
}

function WiringList({ wiring, run }: { wiring: Wiring[]; run: Run }) {
    if (wiring.length === 0) return <Hint>It depends on nothing, so there is nothing to wire.</Hint>
    return (
        <ul className="divide-border divide-y text-sm">
            {wiring.map((entry) => {
                const dependency = run.after.services.find((service) => service.id === entry.dependencyId)?.name ?? entry.dependencyId
                const health = HEALTH_WORDS[entry.health]
                return (
                    <li key={entry.dependencyId} className="space-y-1 py-2">
                        <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
                            <p>
                                <span className="font-medium">{dependency}</span> uses {summarizeResolved(entry.resolved, run.after)}
                            </p>
                            <StatusMark tone={health.tone} word={health.word} />
                        </div>
                        <p className="text-muted-foreground">{entry.reason}</p>
                    </li>
                )
            })}
        </ul>
    )
}

export function Simulator({
    state,
    serviceId,
    options,
    onRunForReal,
}: {
    state: PreviewState
    serviceId: string
    options: ApplyOptions
    onRunForReal: (change: (current: PreviewState) => PreviewState) => void
}) {
    const [form, setForm] = useState<Form>(initialForm)
    const [run, setRun] = useState<Run | null>(null)
    const set = (patch: Partial<Form>) => setForm((current) => ({ ...current, ...patch }))

    const simulate = () => {
        const ctx = toContext(form)
        const plan = planEvent(state, ctx)
        setRun({ ctx, plan, after: applyPlan(state, plan, ctx, options), before: state })
    }
    const runForReal = () => {
        if (!run) return
        const { ctx } = run
        onRunForReal((current) => applyPlan(current, planEvent(current, ctx), ctx, options))
        notify.success('Plan applied', 'The previews are in the Current previews list. Nothing was sent to a server.')
    }

    const ordered = run ? [...run.plan].sort((a, b) => Number(b.serviceId === serviceId) - Number(a.serviceId === serviceId)) : []

    return (
        <div className="space-y-6">
            <form
                className="space-y-4"
                onSubmit={(event) => {
                    event.preventDefault()
                    simulate()
                }}
            >
                <div className="grid gap-4 sm:grid-cols-2">
                    <ChoiceField label="Event" value={form.event} options={EVENT_CHOICES} onChange={(event) => set({ event })} />
                    <Field label="Pull request number" hint="Leave empty for a plain push to a branch.">
                        <NumberInput min={1} value={form.prNumber} onChange={(prNumber) => set({ prNumber })} />
                    </Field>
                    <Field label="Branch">
                        <TextInput mono value={form.branch} onChange={(event) => set({ branch: event.target.value })} />
                    </Field>
                    <Field label="Target branch">
                        <TextInput mono value={form.baseBranch} onChange={(event) => set({ baseBranch: event.target.value })} />
                    </Field>
                    <Field label="Title">
                        <TextInput value={form.title} onChange={(event) => set({ title: event.target.value })} />
                    </Field>
                    <Field label="Author">
                        <TextInput value={form.author} onChange={(event) => set({ author: event.target.value })} />
                    </Field>
                    <Field label="Author’s teams" hint="Separated by commas.">
                        <ListInput mode="commas" value={form.teams} onChange={(teams) => set({ teams })} />
                    </Field>
                    <Field label="Labels" hint="Separated by commas.">
                        <ListInput mode="commas" value={form.labels} onChange={(labels) => set({ labels })} />
                    </Field>
                </div>
                {form.event === 'comment' ? (
                    <Field label="Comment">
                        <TextInput value={form.comment} placeholder="/preview" onChange={(event) => set({ comment: event.target.value })} />
                    </Field>
                ) : null}
                <Field label="Changed files" hint="One path per line, such as apps/web/src/checkout.tsx. Empty means unknown, which counts as touching everything.">
                    <ListInput mode="lines" mono rows={4} placeholder={'apps/web/src/checkout.tsx\napps/api/src/cart.ts'} value={form.changedPaths} onChange={(changedPaths) => set({ changedPaths })} />
                </Field>
                <div className="flex flex-wrap gap-x-8 gap-y-2">
                    <Checkbox label="Draft" checked={form.draft} onCheckedChange={(draft) => set({ draft })} />
                    <Checkbox label="From a fork" checked={form.fork} onCheckedChange={(fork) => set({ fork })} />
                </div>
                <div className="flex flex-wrap gap-2">
                    <Button type="submit" variant="primary">
                        Show what would happen
                    </Button>
                    <Button variant="secondary" disabled={run === null} onClick={runForReal}>
                        Run it for real
                    </Button>
                </div>
                <Hint>“Show what would happen” changes nothing. “Run it for real” applies the plan to the previews on this screen; nothing is sent to a server.</Hint>
            </form>

            <section aria-label="Result" aria-live="polite" className="space-y-3">
                {run === null ? null : ordered.length === 0 ? (
                    <EmptyState title="No service has preview mode on" hint="Turn it on for a service and run this again." />
                ) : (
                    <ul className="space-y-3">
                        {ordered.map((planned) => {
                            const service = run.after.services.find((entry) => entry.id === planned.serviceId)
                            const words = ACTION_WORDS[planned.action]
                            const deployment = planned.action === 'create' || planned.action === 'update' ? resultingDeployment(run, planned) : undefined
                            return (
                                <li key={planned.serviceId} className="border-border bg-card space-y-3 rounded-lg border p-3">
                                    <div className="flex flex-wrap items-center justify-between gap-2">
                                        <div className="flex flex-wrap items-center gap-2">
                                            <span className="font-medium">{service?.name ?? planned.serviceId}</span>
                                            {planned.serviceId === serviceId ? <Badge>This service</Badge> : null}
                                        </div>
                                        <StatusMark tone={words.tone} word={words.word} />
                                    </div>
                                    <p className="text-sm">{planned.reason}</p>
                                    {planned.baselineEnvironmentId !== null ? <p className="text-muted-foreground text-sm">Cut from {envName(run.after.environments, planned.baselineEnvironmentId)}.</p> : null}
                                    {planned.needs ? <p className="text-sm">Needs: {planned.needs}.</p> : null}
                                    {planned.evict ? <p className="text-sm">Removes the oldest preview to make room.</p> : null}
                                    {deployment ? (
                                        <div className="space-y-1">
                                            <p className="text-sm font-medium">What it would be wired to</p>
                                            <WiringList wiring={deployment.wiring} run={run} />
                                        </div>
                                    ) : null}
                                </li>
                            )
                        })}
                    </ul>
                )}
            </section>
        </div>
    )
}
