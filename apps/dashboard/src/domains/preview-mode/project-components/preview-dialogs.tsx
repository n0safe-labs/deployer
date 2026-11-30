'use client'

import { useMemo, useState } from 'react'

import { Button, ConfirmDialog, Dialog, DialogContent, Field, InlineAlert, notify, Select, type SelectOption } from '@deployer/ui/dashboard'

import { destroyPreview, extendPreview, moveBaseline, reevaluate, repoint, unpin, type WiringChange } from '../plan'
import { summarizeResolved } from '../resolve'

import { HealthMark } from './parts'
import { ResolutionFields } from './resolution-fields'
import {
    ACTOR,
    connectedTo,
    deploymentTitle,
    draftFrom,
    draftProblem,
    envName,
    serviceName,
    SEVERITY_MARK,
    simulateRepoint,
    toResolution,
    type Draft,
} from './wiring-model'

import type { PreviewState } from '../types'

/**
 * Every dialog behind the actions on a preview. The screens only say WHICH one to open
 * (`DialogRequest`); each dialog runs the pure function from `../plan` on a copy first, shows what
 * would change, and applies it only when asked.
 */

export type Apply = (change: (current: PreviewState) => PreviewState) => void

export type DialogRequest =
    | { type: 'repoint'; previewId: string; dependencyId: string }
    | { type: 'reevaluate'; previewId: string }
    | { type: 'baseline'; previewId: string }
    | { type: 'destroy'; previewId: string }

// ── actions that need no dialog ──────────────────────────────────────────────

export function unpinWiring(state: PreviewState, apply: Apply, previewId: string, dependencyId: string): void {
    apply((current) => unpin(current, previewId, dependencyId))
    notify.success(`${serviceName(state, dependencyId)} is back under the rules`, 'The next re-evaluation can move it.')
}

export function extendBy(apply: Apply, previewId: string, hours: number): void {
    apply((current) => extendPreview(current, previewId, hours))
    notify.success(`Expiry extended by ${hours % 24 === 0 ? `${String(hours / 24)} ${hours === 24 ? 'day' : 'days'}` : `${String(hours)} hours`}`)
}

// ── the host ─────────────────────────────────────────────────────────────────

export function PreviewDialogs({ state, apply, request, onClose }: { state: PreviewState; apply: Apply; request: DialogRequest | null; onClose: () => void }) {
    if (request === null) return null
    switch (request.type) {
        case 'repoint':
            return <RepointDialog key={`${request.previewId}:${request.dependencyId}`} state={state} apply={apply} previewId={request.previewId} dependencyId={request.dependencyId} onClose={onClose} />
        case 'reevaluate':
            return <ChangesDialog key={`re:${request.previewId}`} mode="reevaluate" state={state} apply={apply} previewId={request.previewId} onClose={onClose} />
        case 'baseline':
            return <ChangesDialog key={`base:${request.previewId}`} mode="baseline" state={state} apply={apply} previewId={request.previewId} onClose={onClose} />
        case 'destroy':
            return <DestroyDialog key={`del:${request.previewId}`} state={state} apply={apply} previewId={request.previewId} onClose={onClose} />
    }
}

// ── repoint one dependency ───────────────────────────────────────────────────

function RepointDialog({ state, apply, previewId, dependencyId, onClose }: { state: PreviewState; apply: Apply; previewId: string; dependencyId: string; onClose: () => void }) {
    const deployment = state.deployments.find((entry) => entry.id === previewId)
    const dependency = state.services.find((entry) => entry.id === dependencyId)
    const [draft, setDraft] = useState<Draft>(() => draftFrom(deployment?.wiring.find((wiring) => wiring.dependencyId === dependencyId), deployment?.baselineEnvironmentId ?? ''))
    const problem = draftProblem(draft)
    const outcome = useMemo(() => (problem === undefined && deployment ? simulateRepoint(state, previewId, dependencyId, toResolution(draft)) : null), [problem, deployment, state, previewId, dependencyId, draft])

    if (!deployment) return null
    const name = serviceName(state, dependencyId)
    const owner = serviceName(state, deployment.serviceId)

    const confirm = () => {
        apply((current) => repoint(current, previewId, dependencyId, toResolution(draft), ACTOR))
        notify.success(`${name} repointed for the ${owner} preview`, 'It is pinned: re-evaluating the rules will not change it until you unpin it.')
        onClose()
    }

    return (
        <Dialog
            open
            onOpenChange={(open) => {
                if (!open) onClose()
            }}
        >
            <DialogContent
                title={`Repoint ${name} for the ${owner} preview`}
                description={`${deploymentTitle(state, deployment)}. Your choice is pinned. ${name} still decides what a preview may do with it.`}
                size="lg"
                footer={
                    <>
                        <Button type="button" variant="secondary" onClick={onClose}>
                            Cancel
                        </Button>
                        <Button type="button" variant="primary" disabled={problem !== undefined} onClick={confirm}>
                            {`Repoint ${name}`}
                        </Button>
                    </>
                }
            >
                <div className="space-y-6">
                    <ResolutionFields draft={draft} onChange={setDraft} state={state} dependency={dependency} />

                    <section aria-labelledby="repoint-changes" className="space-y-2">
                        <h3 id="repoint-changes" className="font-display text-lg leading-6 font-semibold">
                            What changes
                        </h3>
                        {problem !== undefined ? <p className="text-muted-foreground text-sm">{problem}</p> : null}
                        {outcome?.before && outcome.after ? (
                            <div className="space-y-3 text-sm">
                                <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1">
                                    <dt className="text-muted-foreground">Now</dt>
                                    <dd>{connectedTo(outcome.before.resolved, state)}</dd>
                                    <dt className="text-muted-foreground">After</dt>
                                    <dd className="font-medium">{connectedTo(outcome.after.resolved, outcome.state)}</dd>
                                    <dt className="text-muted-foreground">Health</dt>
                                    <dd>
                                        <HealthMark health={outcome.after.health} />
                                    </dd>
                                    <dt className="text-muted-foreground">Why</dt>
                                    <dd>{outcome.after.reason}</dd>
                                </dl>
                                {outcome.after.health === 'missing' ? (
                                    <InlineAlert tone="warn" title="The preview could not reach it">
                                        {name} would not be connected. The preview starts without it, or is blocked, until you choose something else.
                                    </InlineAlert>
                                ) : null}
                                {outcome.added.length > 0 ? (
                                    <ul className="space-y-1">
                                        {outcome.added.map((violation, index) => (
                                            <li key={`${violation.message}-${String(index)}`}>
                                                <span className="font-medium">{SEVERITY_MARK[violation.severity].word}.</span> {violation.message}
                                            </li>
                                        ))}
                                    </ul>
                                ) : null}
                            </div>
                        ) : null}
                    </section>
                </div>
            </DialogContent>
        </Dialog>
    )
}

// ── re-evaluate and move the baseline ────────────────────────────────────────

function ChangeList({ changes, before, after }: { changes: readonly WiringChange[]; before: PreviewState; after: PreviewState }) {
    return (
        <ul className="divide-border border-border divide-y rounded-lg border">
            {changes.map((change) => (
                <li key={`${change.previewId}:${change.dependencyId}`} className="space-y-0.5 px-3 py-2 text-sm">
                    <p className="font-medium">{serviceName(before, change.dependencyId)}</p>
                    <p className="text-muted-foreground">
                        {summarizeResolved(change.from, before)} <span aria-hidden>to</span>
                        <span className="sr-only"> changes to </span> <span className="text-foreground">{summarizeResolved(change.to, after)}</span>
                    </p>
                </li>
            ))}
        </ul>
    )
}

function ChangesDialog({ state, apply, previewId, mode, onClose }: { state: PreviewState; apply: Apply; previewId: string; mode: 'reevaluate' | 'baseline'; onClose: () => void }) {
    const deployment = state.deployments.find((entry) => entry.id === previewId)
    const [environmentId, setEnvironmentId] = useState(deployment?.baselineEnvironmentId ?? '')

    const result = useMemo(() => {
        if (!deployment) return null
        if (mode === 'reevaluate') return reevaluate(state, previewId)
        if (environmentId === deployment.baselineEnvironmentId) return { state, changes: [] }
        return moveBaseline(state, previewId, environmentId)
    }, [deployment, mode, state, previewId, environmentId])

    if (!deployment || result === null) return null
    const owner = serviceName(state, deployment.serviceId)
    const pinned = deployment.wiring.filter((wiring) => wiring.pinned).length
    const sameBaseline = mode === 'baseline' && environmentId === deployment.baselineEnvironmentId
    const environmentOptions: SelectOption[] = state.environments.map((env) => ({ value: env.id, label: env.name, description: env.id === deployment.baselineEnvironmentId ? 'The current baseline' : env.kind }))
    const nothingToDo = mode === 'reevaluate' ? result.changes.length === 0 : sameBaseline

    const confirm = () => {
        if (mode === 'reevaluate') {
            apply((current) => reevaluate(current, previewId).state)
            notify.success(`${String(result.changes.length)} ${result.changes.length === 1 ? 'dependency' : 'dependencies'} moved`, `The ${owner} preview follows its rules again.`)
        } else {
            apply((current) => moveBaseline(current, previewId, environmentId).state)
            notify.success(`The ${owner} preview is now cut from ${envName(state, environmentId)}`)
        }
        onClose()
    }

    return (
        <Dialog
            open
            onOpenChange={(open) => {
                if (!open) onClose()
            }}
        >
            <DialogContent
                title={mode === 'reevaluate' ? `Re-evaluate the ${owner} preview` : `Move the ${owner} preview to another baseline`}
                description={mode === 'reevaluate' ? 'Runs every rule again for this preview, for example after a label was added or a peer preview appeared.' : 'The baseline is the environment the rest of the system comes from. Dependencies that follow the baseline move with it.'}
                size="lg"
                footer={
                    <>
                        <Button type="button" variant="secondary" onClick={onClose}>
                            Cancel
                        </Button>
                        <Button type="button" variant="primary" disabled={nothingToDo} onClick={confirm}>
                            {mode === 'reevaluate' ? 'Re-evaluate' : `Move to ${envName(state, environmentId)}`}
                        </Button>
                    </>
                }
            >
                <div className="space-y-4">
                    {mode === 'baseline' ? (
                        <Field label="Cut from">
                            <Select value={environmentId} onValueChange={setEnvironmentId} options={environmentOptions} />
                        </Field>
                    ) : null}

                    <section aria-labelledby="changes-heading" className="space-y-2">
                        <h3 id="changes-heading" className="font-display text-lg leading-6 font-semibold">
                            {result.changes.length === 0 ? 'Nothing would move' : `${String(result.changes.length)} ${result.changes.length === 1 ? 'dependency would move' : 'dependencies would move'}`}
                        </h3>
                        {result.changes.length > 0 ? <ChangeList changes={result.changes} before={state} after={result.state} /> : null}
                        {sameBaseline ? <p className="text-muted-foreground text-sm">Choose a different environment to move this preview.</p> : null}
                        {mode === 'baseline' && !sameBaseline && result.changes.length === 0 ? <p className="text-muted-foreground text-sm">No dependency follows the baseline, so only the starting point changes.</p> : null}
                        {pinned > 0 ? <p className="text-muted-foreground text-sm">{`${String(pinned)} pinned ${pinned === 1 ? 'dependency stays' : 'dependencies stay'} where a person put ${pinned === 1 ? 'it' : 'them'}.`}</p> : null}
                    </section>
                </div>
            </DialogContent>
        </Dialog>
    )
}

// ── destroy ──────────────────────────────────────────────────────────────────

function DestroyDialog({ state, apply, previewId, onClose }: { state: PreviewState; apply: Apply; previewId: string; onClose: () => void }) {
    const deployment = state.deployments.find((entry) => entry.id === previewId)
    if (!deployment) return null
    const dependents = state.deployments.filter((entry) => entry.wiring.some((wiring) => wiring.resolved.kind === 'preview' && wiring.resolved.previewId === previewId))
    const title = deploymentTitle(state, deployment)

    return (
        <ConfirmDialog
            open
            onOpenChange={(open) => {
                if (!open) onClose()
            }}
            title={`Destroy the preview ${title}?`}
            consequence="Its address stops answering and its resources are removed now. This cannot be undone; the next update of the change creates a new one."
            confirmLabel="Destroy preview"
            onConfirm={() => {
                apply((current) => destroyPreview(current, previewId))
                notify.success(`Destroyed ${title}`)
            }}
        >
            {dependents.length > 0 ? (
                <p>
                    {`${dependents.map((entry) => serviceName(state, entry.serviceId)).join(', ')} ${dependents.length === 1 ? 'uses' : 'use'} it and will show it as unreachable until re-evaluated.`}
                </p>
            ) : null}
        </ConfirmDialog>
    )
}
