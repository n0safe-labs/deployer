'use client'

import { useMemo, useState } from 'react'

import { useProjectContext } from '@/domains/tree/use-project-groups'
import { AppLink } from '@/lib/app-link'

import { Button, Checkbox, Dialog, DialogContent, Field, notify, StatusMark, TextInput, Textarea } from '@deployer/ui/dashboard'

import { contextFor } from '../demo'
import { applyPlan, planEvent, slug, type ApplyOptions } from '../plan'

import { serviceName } from './wiring-model'

import type { PlannedPreview, PreviewState } from '../types'
import type { Tone } from '@deployer/ui/dashboard'

/**
 * "Create from a pull request": describe a pull request, see what the services' own policies
 * would do with it (the real planner), then create the previews. It is how you try a policy
 * without a Git provider, and how the sample gets a new change.
 */

const ACTION: Record<PlannedPreview['action'], { tone: Tone; word: string }> = {
    create: { tone: 'live', word: 'Create' },
    update: { tone: 'live', word: 'Update' },
    destroy: { tone: 'idle', word: 'Remove' },
    pause: { tone: 'idle', word: 'Pause' },
    skip: { tone: 'idle', word: 'Skip' },
    blocked: { tone: 'fault', word: 'Blocked' },
}

function lines(text: string): string[] {
    return text
        .split(/[\n,]/)
        .map((entry) => entry.trim())
        .filter((entry) => entry !== '')
}

export function CreateFromPrDialog({ open, onOpenChange, projectId, state, apply }: { open: boolean; onOpenChange: (open: boolean) => void; projectId: string; state: PreviewState; apply: (change: (current: PreviewState) => PreviewState) => void }) {
    if (!open) return null
    return <CreateForm projectId={projectId} state={state} apply={apply} onClose={() => onOpenChange(false)} />
}

function CreateForm({ projectId, state, apply, onClose }: { projectId: string; state: PreviewState; apply: (change: (current: PreviewState) => PreviewState) => void; onClose: () => void }) {
    const projectQuery = useProjectContext(projectId)
    const projectName = projectQuery.project?.name ?? 'project'
    const options: ApplyOptions = { baseDomain: projectQuery.baseDomain ?? 'preview.local', projectName }

    const [now] = useState(() => new Date().toISOString())
    const [commit] = useState(() => Date.now().toString(16).padEnd(12, '0').slice(0, 12))
    const [number, setNumber] = useState(() => String(Math.max(0, ...state.deployments.map((deployment) => deployment.ref.prNumber ?? 0)) + 1))
    const [branch, setBranch] = useState('')
    const [baseBranch, setBaseBranch] = useState('main')
    const [title, setTitle] = useState('')
    const [author, setAuthor] = useState('')
    const [labels, setLabels] = useState('')
    const [paths, setPaths] = useState('')
    const [draft, setDraft] = useState(false)
    const [fork, setFork] = useState(false)
    const [attempted, setAttempted] = useState(false)

    const prNumber = Number(number)
    const errors = {
        number: Number.isInteger(prNumber) && prNumber > 0 ? undefined : 'Enter the pull request number, such as 421.',
        branch: branch.trim() === '' ? 'Enter the branch the change is on.' : undefined,
        title: title.trim() === '' ? 'Enter the title of the pull request.' : undefined,
        author: author.trim() === '' ? 'Enter who opened it.' : undefined,
    }
    const valid = errors.number === undefined && errors.branch === undefined && errors.title === undefined && errors.author === undefined

    const ctx = useMemo(
        () =>
            contextFor({
                event: 'pr_opened',
                repo: slug(projectName),
                branch: branch.trim(),
                baseBranch: baseBranch.trim() === '' ? null : baseBranch.trim(),
                commit,
                prNumber: Number.isInteger(prNumber) && prNumber > 0 ? prNumber : null,
                title: title.trim(),
                author: author.trim(),
                labels: lines(labels),
                changedPaths: lines(paths),
                draft,
                fork,
                now,
            }),
        [projectName, branch, baseBranch, commit, prNumber, title, author, labels, paths, draft, fork, now]
    )
    const plan = useMemo(() => (valid ? planEvent(state, ctx) : []), [valid, state, ctx])
    const making = plan.filter((entry) => entry.action === 'create' || entry.action === 'update').length
    const firstService = state.services[0]

    const submit = () => {
        setAttempted(true)
        if (!valid) return
        apply((current) => applyPlan(current, planEvent(current, ctx), ctx, options))
        notify.success(`${String(making)} ${making === 1 ? 'preview' : 'previews'} for pull request ${String(prNumber)}`, 'They appear under Changes.')
        onClose()
    }

    return (
        <Dialog
            open
            onOpenChange={(next) => {
                if (!next) onClose()
            }}
        >
            <DialogContent
                title="Create from a pull request"
                description="Describe the pull request. Each service’s own preview policy decides what happens, and you see it before anything is created."
                size="lg"
                footer={
                    <>
                        <Button type="button" variant="secondary" onClick={onClose}>
                            Cancel
                        </Button>
                        <Button type="button" variant="primary" disabled={valid && making === 0} onClick={submit}>
                            {making > 0 ? `Create ${String(making)} ${making === 1 ? 'preview' : 'previews'}` : 'Create previews'}
                        </Button>
                    </>
                }
            >
                <div className="space-y-6">
                    <div className="grid gap-4 sm:grid-cols-2">
                        <Field label="Pull request number" error={attempted ? errors.number : undefined} required>
                            <TextInput
                                inputMode="numeric"
                                value={number}
                                onChange={(event) => {
                                    setNumber(event.target.value)
                                }}
                                autoComplete="off"
                            />
                        </Field>
                        <Field label="Author" error={attempted ? errors.author : undefined} required>
                            <TextInput
                                value={author}
                                onChange={(event) => {
                                    setAuthor(event.target.value)
                                }}
                                autoComplete="off"
                            />
                        </Field>
                        <Field label="Branch" error={attempted ? errors.branch : undefined} required>
                            <TextInput
                                mono
                                value={branch}
                                onChange={(event) => {
                                    setBranch(event.target.value)
                                }}
                                autoComplete="off"
                            />
                        </Field>
                        <Field label="Target branch">
                            <TextInput
                                mono
                                value={baseBranch}
                                onChange={(event) => {
                                    setBaseBranch(event.target.value)
                                }}
                                autoComplete="off"
                            />
                        </Field>
                    </div>
                    <Field label="Title" error={attempted ? errors.title : undefined} required>
                        <TextInput
                            value={title}
                            onChange={(event) => {
                                setTitle(event.target.value)
                            }}
                            autoComplete="off"
                        />
                    </Field>
                    <div className="grid gap-4 sm:grid-cols-2">
                        <Field label="Labels" optional hint="Separate with commas.">
                            <TextInput
                                value={labels}
                                onChange={(event) => {
                                    setLabels(event.target.value)
                                }}
                                autoComplete="off"
                            />
                        </Field>
                        <Field label="Changed files" optional hint="One per line. Empty means the change touches everything.">
                            <Textarea
                                mono
                                rows={3}
                                value={paths}
                                onChange={(event) => {
                                    setPaths(event.target.value)
                                }}
                            />
                        </Field>
                    </div>
                    <div className="space-y-3">
                        <Checkbox checked={draft} onCheckedChange={setDraft} label="Draft pull request" description="Most policies skip drafts." />
                        <Checkbox checked={fork} onCheckedChange={setFork} label="Comes from a fork" description="Forks do not get secrets, and some services refuse them." />
                    </div>

                    <section aria-labelledby="create-plan" className="space-y-2">
                        <h3 id="create-plan" className="font-display text-lg leading-6 font-semibold">
                            What would happen
                        </h3>
                        {!valid ? (
                            <p className="text-muted-foreground text-sm">Fill in the pull request to see what each service would do.</p>
                        ) : plan.length === 0 ? (
                            <p className="text-muted-foreground text-sm">
                                No service of this project has preview mode on, so nothing would be created.{' '}
                                <AppLink href={firstService ? `/groups/services/${firstService.id}/previews` : `/groups`} className="text-foreground underline">
                                    Turn it on in a service’s Previews tab
                                </AppLink>
                                , or load the sample company from this page.
                            </p>
                        ) : (
                            <ul className="divide-border border-border divide-y rounded-lg border">
                                {plan.map((entry) => (
                                    <li key={entry.serviceId} className="flex flex-wrap items-start gap-x-3 gap-y-1 px-3 py-2 text-sm">
                                        <span className="w-28 shrink-0 font-medium">{serviceName(state, entry.serviceId)}</span>
                                        <span className="w-24 shrink-0">
                                            <StatusMark tone={ACTION[entry.action].tone} word={ACTION[entry.action].word} />
                                        </span>
                                        <span className="text-muted-foreground min-w-0 flex-1">{entry.reason}</span>
                                    </li>
                                ))}
                            </ul>
                        )}
                    </section>
                </div>
            </DialogContent>
        </Dialog>
    )
}
