'use client'

import { useState } from 'react'

import type { ReleasePreview } from '@deployer/bff-contracts'
import {
    Badge,
    Button,
    Checkbox,
    Field,
    InlineAlert,
    StatusMark,
    Textarea,
    TextInput,
    type Tone,
} from '@deployer/ui/dashboard'

import { resolveSetting } from '../../tree/settings-previews/settings'
import { previewStateFromTree } from '../core/from-tree'
import { envName } from '../core/labels'
import { applyPlan, planEvent } from '../core/plan'
import { summarizeResolved, violationsFor } from '../core/resolve'
import { PREVIEW_EVENTS } from '../core/types'

import { ChoiceField, Hint, parseList, type Choice } from './fields'

import type { TreeState } from '../../tree/core/types'
import type {
    PlannedPreview,
    PreviewContext,
    PreviewDeployment,
    PreviewEvent,
    PreviewState,
    Wiring,
    WiringHealth,
} from '../core/types'

const ACTION_WORDS: Record<
    PlannedPreview['action'],
    { tone: Tone; word: string }
> = {
    create: { tone: 'motion', word: 'Create' },
    update: { tone: 'motion', word: 'Update' },
    destroy: { tone: 'idle', word: 'Destroy' },
    pause: { tone: 'idle', word: 'Pause' },
    skip: { tone: 'idle', word: 'Skip' },
    blocked: { tone: 'fault', word: 'Denied' },
}

const HEALTH_WORDS: Record<WiringHealth, { tone: Tone; word: string }> = {
    ok: { tone: 'live', word: 'Wired' },
    degraded: { tone: 'idle', word: 'Degraded' },
    missing: { tone: 'fault', word: 'Denied' },
}

const EVENT_CHOICES: readonly Choice<PreviewEvent>[] = PREVIEW_EVENTS.map(
    (entry) => ({ value: entry.value, label: entry.label })
)

interface Form {
    event: PreviewEvent
    branch: string
    baseBranch: string
    prNumber: string
    title: string
    author: string
    labels: string
    changedPaths: string
    comment: string
    draft: boolean
    fork: boolean
}

function initialForm(): Form {
    return {
        event: 'pr_opened',
        branch: 'feature/example',
        baseBranch: 'main',
        prNumber: '42',
        title: 'Preview a change',
        author: 'you',
        labels: '',
        changedPaths: '',
        comment: '/preview',
        draft: false,
        fork: false,
    }
}

function toContext(form: Form, now: string): PreviewContext {
    const pr = form.prNumber.trim() === '' ? null : Number(form.prNumber)
    return {
        event: form.event,
        repo: 'local/changes',
        branch:
            form.branch.trim() === '' ? 'feature/example' : form.branch.trim(),
        baseBranch:
            form.baseBranch.trim() === '' ? null : form.baseBranch.trim(),
        commit: '0000000000000000000000000000000000000000',
        prNumber: pr !== null && Number.isFinite(pr) ? pr : null,
        title: form.title,
        author: form.author.trim() === '' ? 'you' : form.author.trim(),
        teams: [],
        labels: parseList(form.labels, 'commas'),
        draft: form.draft,
        fork: form.fork,
        changedPaths: parseList(form.changedPaths, 'lines'),
        comment: form.event === 'comment' ? form.comment : null,
        linkedRefs: [],
        now,
    }
}

function domainFor(state: TreeState, serviceId: string): string {
    const value = resolveSetting(state, serviceId, 'domains.domain')?.value
    return typeof value === 'string' && value !== '' ? value : 'preview.local'
}

function projectNameFor(state: TreeState): string {
    return (
        state.groups.find((group) => group.parentId === null)?.name ?? 'preview'
    )
}

interface Run {
    ctx: PreviewContext
    before: PreviewState
    plan: PlannedPreview[]
    after: PreviewState
}

function deploymentFor(
    run: Run,
    planned: PlannedPreview
): PreviewDeployment | undefined {
    const matches = (deployment: PreviewDeployment): boolean =>
        run.ctx.prNumber !== null && deployment.ref.prNumber !== null
            ? deployment.ref.prNumber === run.ctx.prNumber
            : deployment.ref.branch === run.ctx.branch
    if (planned.action === 'destroy' || planned.action === 'pause') {
        return run.before.deployments.find(
            (deployment) =>
                deployment.serviceId === planned.serviceId &&
                matches(deployment)
        )
    }
    const beforeIds = new Set(
        run.before.deployments.map((deployment) => deployment.id)
    )
    const candidates = run.after.deployments.filter(
        (deployment) => deployment.serviceId === planned.serviceId
    )
    return (
        candidates.find((deployment) => !beforeIds.has(deployment.id)) ??
        candidates.find((deployment) => matches(deployment))
    )
}

function chosenByWords(wiring: Wiring): string {
    switch (wiring.chosenBy.type) {
        case 'rule':
            return `Rule: ${wiring.chosenBy.name}`
        case 'default':
            return 'Policy default'
        case 'fallback':
            return `Fallback from ${wiring.chosenBy.from}`
        case 'manual':
            return `Set by ${wiring.chosenBy.by}`
    }
}

function WiringList({
    run,
    deployment,
}: {
    run: Run
    deployment: PreviewDeployment
}) {
    if (deployment.wiring.length === 0)
        return <Hint>It depends on nothing, so there is nothing to wire.</Hint>
    return (
        <ul className="divide-border divide-y text-sm">
            {deployment.wiring.map((wiring) => {
                const dependency =
                    run.after.services.find(
                        (service) => service.id === wiring.dependencyId
                    )?.name ?? wiring.dependencyId
                const health = HEALTH_WORDS[wiring.health]
                return (
                    <li key={wiring.dependencyId} className="space-y-1 py-2">
                        <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
                            <p>
                                <span className="font-medium">
                                    {dependency}
                                </span>{' '}
                                uses{' '}
                                {summarizeResolved(wiring.resolved, run.after)}
                            </p>
                            <StatusMark tone={health.tone} word={health.word} />
                        </div>
                        <p className="text-muted-foreground">{wiring.reason}</p>
                        <p className="text-muted-foreground text-xs">
                            {chosenByWords(wiring)}
                        </p>
                    </li>
                )
            })}
        </ul>
    )
}

/**
 * A dry run of the planner against the real tree.
 *
 * The inputs describe a change; the state comes from `previewStateFromTree`, which reads every
 * `previews.*` setting through `resolveSetting`, the service/port/binding graph and (when the
 * caller passes them) the project's running previews. Nothing is written and no sample services
 * are invented: a service that is not in the tree cannot appear here.
 */
export function PreviewSimulator({
    state,
    serviceId,
    existingPreviews,
}: {
    state: TreeState
    serviceId: string
    existingPreviews: readonly ReleasePreview[]
}) {
    const [form, setForm] = useState<Form>(initialForm)
    const [run, setRun] = useState<Run | null>(null)
    const [error, setError] = useState<string | null>(null)
    const set = (patch: Partial<Form>) => {
        setForm((current) => ({ ...current, ...patch }))
    }

    const simulate = () => {
        try {
            const now = new Date().toISOString()
            const before = previewStateFromTree(state, {
                existing: existingPreviews,
                now,
            })
            const ctx = toContext(form, now)
            const plan = planEvent(before, ctx)
            const after = applyPlan(before, plan, ctx, {
                baseDomain: domainFor(state, serviceId),
                projectName: projectNameFor(state),
            })
            setError(null)
            setRun({ ctx, before, plan, after })
        } catch (cause) {
            setRun(null)
            setError(
                cause instanceof Error
                    ? cause.message
                    : 'The planner could not read the current tree.'
            )
        }
    }

    const ordered =
        run === null
            ? []
            : [...run.plan].sort(
                  (a, b) =>
                      Number(b.serviceId === serviceId) -
                      Number(a.serviceId === serviceId)
              )
    const plannedByService = new Map(
        ordered.map((planned) => [planned.serviceId, planned])
    )
    const rows =
        run === null
            ? []
            : run.before.services
                  .filter(
                      (service) =>
                          service.preview?.enabled === true ||
                          service.id === serviceId
                  )
                  .map(
                      (service) =>
                          plannedByService.get(service.id) ?? {
                              serviceId: service.id,
                              action: 'skip' as const,
                              reason: 'Preview mode is off for this service.',
                              rule: 'Preview mode',
                              groupKey: null,
                              baselineEnvironmentId: null,
                              needs: null,
                              evict: null,
                          }
                  )
    const sortedRows = [...rows].sort(
        (a, b) =>
            Number(b.serviceId === serviceId) -
            Number(a.serviceId === serviceId)
    )

    return (
        <div className="space-y-5">
            <form
                className="space-y-4"
                onSubmit={(event) => {
                    event.preventDefault()
                    simulate()
                }}
            >
                <div className="grid gap-4 sm:grid-cols-2">
                    <ChoiceField
                        label="Event"
                        value={form.event}
                        options={EVENT_CHOICES}
                        onChange={(event) => {
                            set({ event })
                        }}
                    />
                    <Field
                        label="Pull request number"
                        hint="Empty for a plain push to a branch."
                    >
                        <TextInput
                            inputMode="numeric"
                            value={form.prNumber}
                            onChange={(event) => {
                                set({ prNumber: event.target.value })
                            }}
                        />
                    </Field>
                    <Field label="Branch">
                        <TextInput
                            mono
                            value={form.branch}
                            onChange={(event) => {
                                set({ branch: event.target.value })
                            }}
                        />
                    </Field>
                    <Field label="Target branch">
                        <TextInput
                            mono
                            value={form.baseBranch}
                            onChange={(event) => {
                                set({ baseBranch: event.target.value })
                            }}
                        />
                    </Field>
                    <Field label="Labels" hint="Separated by commas.">
                        <TextInput
                            placeholder="preview, migration"
                            value={form.labels}
                            onChange={(event) => {
                                set({ labels: event.target.value })
                            }}
                        />
                    </Field>
                    <Field label="Author">
                        <TextInput
                            value={form.author}
                            onChange={(event) => {
                                set({ author: event.target.value })
                            }}
                        />
                    </Field>
                    <Field label="Title">
                        <TextInput
                            value={form.title}
                            onChange={(event) => {
                                set({ title: event.target.value })
                            }}
                        />
                    </Field>
                    {form.event === 'comment' ? (
                        <Field label="Comment">
                            <TextInput
                                value={form.comment}
                                onChange={(event) => {
                                    set({ comment: event.target.value })
                                }}
                            />
                        </Field>
                    ) : null}
                </div>
                <Field
                    label="Changed files"
                    hint="One path per line. Empty means unknown, which counts as touching everything."
                >
                    <Textarea
                        mono
                        rows={3}
                        placeholder={
                            'apps/web/src/checkout.tsx\napps/api/src/cart.ts'
                        }
                        value={form.changedPaths}
                        onChange={(event) => {
                            set({ changedPaths: event.target.value })
                        }}
                    />
                </Field>
                <div className="flex flex-wrap gap-x-8 gap-y-2">
                    <Checkbox
                        label="Draft"
                        checked={form.draft}
                        onCheckedChange={(draft) => {
                            set({ draft })
                        }}
                    />
                    <Checkbox
                        label="From a fork"
                        checked={form.fork}
                        onCheckedChange={(fork) => {
                            set({ fork })
                        }}
                    />
                </div>
                <div className="flex flex-wrap items-center gap-3">
                    <Button type="submit" variant="primary">
                        Run simulation
                    </Button>
                    <Hint>
                        Nothing is created or changed. The result uses the
                        settings and services saved in the tree now.
                    </Hint>
                </div>
                {error !== null ? (
                    <InlineAlert
                        tone="warn"
                        title="The simulation could not run"
                    >
                        {error}
                    </InlineAlert>
                ) : null}
            </form>

            <section
                aria-label="Simulation result"
                aria-live="polite"
                className="space-y-3"
            >
                {run === null ? (
                    <Hint>
                        Choose the change and run the simulation to see what
                        each service’s persisted policy would do.
                    </Hint>
                ) : (
                    <>
                        <div className="flex flex-wrap items-center gap-2">
                            <Badge>{`${String(sortedRows.length)} ${sortedRows.length === 1 ? 'service' : 'services'} considered`}</Badge>
                            {run.before.deployments.length > 0 ? (
                                <Badge>{`${String(run.before.deployments.length)} running previews read as existing`}</Badge>
                            ) : (
                                <Badge>No running previews were read</Badge>
                            )}
                        </div>
                        <ul className="space-y-3">
                            {sortedRows.map((planned) => {
                                const service = run.after.services.find(
                                    (entry) => entry.id === planned.serviceId
                                )
                                const words = ACTION_WORDS[planned.action]
                                const deployment =
                                    planned.action === 'create' ||
                                    planned.action === 'update' ||
                                    planned.action === 'destroy' ||
                                    planned.action === 'pause'
                                        ? deploymentFor(run, planned)
                                        : undefined
                                const denied =
                                    deployment?.wiring.filter(
                                        (wiring) =>
                                            wiring.resolved.kind === 'denied'
                                    ).length ?? 0
                                const warnings =
                                    deployment !== undefined &&
                                    (planned.action === 'create' ||
                                        planned.action === 'update')
                                        ? violationsFor(run.after, deployment)
                                        : []
                                return (
                                    <li
                                        key={planned.serviceId}
                                        className="border-border bg-card space-y-3 rounded-lg border p-3"
                                    >
                                        <div className="flex flex-wrap items-center justify-between gap-2">
                                            <div className="flex flex-wrap items-center gap-2">
                                                <span className="font-medium">
                                                    {service?.name ??
                                                        planned.serviceId}
                                                </span>
                                                {planned.serviceId ===
                                                serviceId ? (
                                                    <Badge>This service</Badge>
                                                ) : null}
                                                {planned.rule !== null ? (
                                                    <Badge>{`Decided by: ${planned.rule}`}</Badge>
                                                ) : null}
                                                {denied > 0 ? (
                                                    <StatusMark
                                                        tone="fault"
                                                        word={`${String(denied)} ${denied === 1 ? 'dependency' : 'dependencies'} denied`}
                                                    />
                                                ) : null}
                                            </div>
                                            <StatusMark
                                                tone={words.tone}
                                                word={words.word}
                                            />
                                        </div>
                                        <p className="text-sm">
                                            {planned.reason}
                                        </p>
                                        {planned.baselineEnvironmentId !==
                                        null ? (
                                            <p className="text-muted-foreground text-sm">
                                                Cut from{' '}
                                                {envName(
                                                    run.after.environments,
                                                    planned.baselineEnvironmentId
                                                )}
                                                .
                                            </p>
                                        ) : null}
                                        {planned.needs !== null ? (
                                            <p className="text-sm">
                                                Needs: {planned.needs}.
                                            </p>
                                        ) : null}
                                        {planned.evict !== null ? (
                                            <p className="text-sm">
                                                Removes the oldest preview to
                                                make room.
                                            </p>
                                        ) : null}
                                        {deployment !== undefined ? (
                                            <div className="space-y-1">
                                                <p className="text-muted-foreground text-sm">
                                                    {deployment.url === null ? (
                                                        'No address'
                                                    ) : (
                                                        <span className="font-mono">
                                                            {deployment.url}
                                                        </span>
                                                    )}
                                                </p>
                                                <WiringList
                                                    run={run}
                                                    deployment={deployment}
                                                />
                                            </div>
                                        ) : null}
                                        {warnings.length > 0 ? (
                                            <ul className="space-y-1 text-sm">
                                                {warnings.map((warning) => (
                                                    <li
                                                        key={warning.message}
                                                        className={
                                                            warning.severity ===
                                                            'danger'
                                                                ? 'text-fault'
                                                                : 'text-muted-foreground'
                                                        }
                                                    >
                                                        {`${warning.severity === 'danger' ? 'Danger' : warning.severity === 'warn' ? 'Warning' : 'Note'}: ${warning.message}`}
                                                    </li>
                                                ))}
                                            </ul>
                                        ) : null}
                                    </li>
                                )
                            })}
                        </ul>
                        <Hint>
                            The plan is a dry run of the recovered pure planner.
                            It does not create a deployment, a preview or a
                            settings row.
                        </Hint>
                    </>
                )}
            </section>
        </div>
    )
}
