'use client'

import { ArrowRight, Copy, Pause, Play } from 'lucide-react'
import { useState } from 'react'

import type { DeclarativeEnvironmentCloneResult } from '@deployer/bff-contracts/modules/declarative'
import {
    Badge,
    Button,
    Checkbox,
    ConfirmDialog,
    EmptyState,
    Field,
    FormSheet,
    InlineAlert,
    Panel,
    SegmentedControl,
    Select,
    StatusMark,
    Textarea,
    TextInput,
} from '@deployer/ui/dashboard'

import {
    useCloneEnvironment,
    usePauseEnvironment,
    usePromoteEnvironment,
} from '../hooks'
import {
    cloneChangeSummaryText,
    cloneFormErrors,
    defaultCloneForm,
    environmentStateWord,
    pauseConsequence,
    pauseInput,
    promoteResultText,
    summarizeCloneChanges,
    toCloneInput,
} from '../model'

import type { CloneFormState } from '../model'

/** One environment a lifecycle action can act on. */
export interface EnvironmentActionTarget {
    id: string
    name: string
    slug?: string
    kind: string
    paused: boolean
    requireApproval?: boolean
    status?: string
}

interface PendingClone {
    source: EnvironmentActionTarget
    form: CloneFormState
    preview: DeclarativeEnvironmentCloneResult
}

interface PromoteResult {
    targetName: string
    status: string
    message: string
}

/**
 * Per-environment lifecycle actions for the selected project: clone,
 * pause/resume and promote.
 *
 * Clone and promote are deliberately separate verbs with separate sheets.
 * A clone copies declarations and starts as a dry-run preview; a promotion
 * replays one successful deployment's exact artifact through the runtime,
 * which keeps its own ledger and approval rule. The eligibility hook in
 * `domains/insights` is service-scoped (it reads a service's settings
 * block) and no environment-level equivalent exists, so this sheet does not
 * invent a gate: it sends the request and shows the runtime's answer,
 * including an `awaiting_approval` park.
 */
export function EnvironmentActions({
    projectId,
    environments,
}: {
    projectId: string
    environments: readonly EnvironmentActionTarget[]
}) {
    const clone = useCloneEnvironment()
    const pause = usePauseEnvironment()
    const promote = usePromoteEnvironment()

    const [cloneSource, setCloneSource] =
        useState<EnvironmentActionTarget | null>(null)
    const [cloneForm, setCloneForm] = useState<CloneFormState>(() =>
        defaultCloneForm()
    )
    const [cloneErrors, setCloneErrors] = useState<
        Partial<Record<'name' | 'existingEnvironmentId', string>>
    >({})
    const [pendingClone, setPendingClone] = useState<PendingClone | null>(null)

    const [pauseTarget, setPauseTarget] =
        useState<EnvironmentActionTarget | null>(null)

    const [promoteTarget, setPromoteTarget] =
        useState<EnvironmentActionTarget | null>(null)
    const [deploymentId, setDeploymentId] = useState('')
    const [promoteNote, setPromoteNote] = useState('')
    const [promoteProblem, setPromoteProblem] = useState<string | undefined>(
        undefined
    )
    const [confirmingPromote, setConfirmingPromote] = useState(false)
    const [promoteResult, setPromoteResult] = useState<PromoteResult | null>(
        null
    )

    const openClone = (source: EnvironmentActionTarget) => {
        setCloneForm(defaultCloneForm())
        setCloneErrors({})
        setCloneSource(source)
    }

    const previewClone = async () => {
        if (cloneSource === null) return
        const errors = cloneFormErrors(
            cloneForm,
            cloneSource.id,
            environments.map((entry) => entry.id)
        )
        setCloneErrors(errors)
        if (Object.keys(errors).length > 0) return
        try {
            const preview = await clone.mutateAsync({
                params: { projectId, environmentId: cloneSource.id },
                body: toCloneInput(cloneForm, true),
            })
            setPendingClone({ source: cloneSource, form: cloneForm, preview })
            setCloneSource(null)
        } catch {
            // The mutation toast already said what failed; keep the sheet.
        }
    }

    const confirmClone = async () => {
        if (pendingClone === null) return undefined
        await clone.mutateAsync({
            params: {
                projectId,
                environmentId: pendingClone.source.id,
            },
            body: toCloneInput(pendingClone.form, false),
        })
        setPendingClone(null)
        return undefined
    }

    const previewPromote = () => {
        if (promoteTarget === null) return
        if (deploymentId.trim() === '') {
            setPromoteProblem('Name the successful deployment to replay')
            return
        }
        if (promoteNote.trim().length > 500) {
            setPromoteProblem('Notes are at most 500 characters')
            return
        }
        setPromoteProblem(undefined)
        setConfirmingPromote(true)
    }

    const confirmPromote = async () => {
        if (promoteTarget === null) return undefined
        const result = await promote.mutateAsync({
            params: { projectId, environmentId: promoteTarget.id },
            body: {
                deploymentId: deploymentId.trim(),
                ...(promoteNote.trim() === ''
                    ? {}
                    : { note: promoteNote.trim() }),
            },
        })
        setPromoteResult({
            targetName: promoteTarget.name,
            status: result.status,
            message: result.message,
        })
        setPromoteTarget(null)
        setDeploymentId('')
        setPromoteNote('')
        return undefined
    }

    return (
        <Panel
            title="Environment actions"
            description="Clone declarations into another environment, pause one so it takes no new deployments, or replay a successful deployment into it."
        >
            {promoteResult !== null ? (
                <div className="px-4 pt-4">
                    <InlineAlert
                        tone={
                            promoteResult.status === 'awaiting_approval'
                                ? 'warn'
                                : 'info'
                        }
                        title={`Promotion to ${promoteResult.targetName}`}
                    >
                        {promoteResultText(promoteResult)}
                    </InlineAlert>
                </div>
            ) : null}

            {environments.length === 0 ? (
                <EmptyState
                    title="No environments in this project"
                    hint="Clone needs a source environment. Create one first, then clone its declarations from here."
                />
            ) : (
                <ul className="divide-border divide-y">
                    {environments.map((environment) => (
                        <li
                            key={environment.id}
                            className="flex flex-wrap items-center justify-between gap-3 px-4 py-3"
                        >
                            <div className="min-w-0 space-y-1">
                                <p className="flex flex-wrap items-center gap-2 font-medium">
                                    {environment.name}
                                    <StatusMark
                                        tone={
                                            environment.paused
                                                ? 'fault'
                                                : 'live'
                                        }
                                        word={environmentStateWord(
                                            environment.paused
                                        )}
                                    />
                                    <Badge>{environment.kind}</Badge>
                                    {environment.requireApproval === true ? (
                                        <Badge>Needs approval</Badge>
                                    ) : null}
                                </p>
                                <p className="text-muted-foreground text-sm">
                                    {environment.slug ?? environment.id}
                                    {environment.status !== undefined
                                        ? ` · ${environment.status}`
                                        : ''}
                                </p>
                            </div>
                            <div className="flex flex-wrap items-center gap-2">
                                <Button
                                    size="sm"
                                    variant="secondary"
                                    iconStart={<Copy aria-hidden />}
                                    onClick={() => {
                                        openClone(environment)
                                    }}
                                >
                                    Clone
                                </Button>
                                {environment.paused ? (
                                    <Button
                                        size="sm"
                                        variant="secondary"
                                        iconStart={<Play aria-hidden />}
                                        onClick={() => {
                                            setPauseTarget(environment)
                                        }}
                                    >
                                        Resume
                                    </Button>
                                ) : (
                                    <Button
                                        size="sm"
                                        variant="secondary"
                                        iconStart={<Pause aria-hidden />}
                                        onClick={() => {
                                            setPauseTarget(environment)
                                        }}
                                    >
                                        Pause
                                    </Button>
                                )}
                                <Button
                                    size="sm"
                                    variant="secondary"
                                    iconStart={<ArrowRight aria-hidden />}
                                    onClick={() => {
                                        setPromoteTarget(environment)
                                        setDeploymentId('')
                                        setPromoteNote('')
                                        setPromoteProblem(undefined)
                                    }}
                                >
                                    Promote to
                                </Button>
                            </div>
                        </li>
                    ))}
                </ul>
            )}

            <FormSheet
                open={cloneSource !== null}
                onOpenChange={(open) => {
                    if (!open) setCloneSource(null)
                }}
                title={`Clone ${cloneSource?.name ?? 'environment'}`}
                description="Copy this environment's declarations into a new environment or one that already exists. A clone is previewed first — nothing is created until you confirm the diff."
                submitLabel="Preview clone"
                pending={clone.pending}
                onSubmit={(event) => {
                    event.preventDefault()
                    void previewClone()
                }}
            >
                <Field label="Clone into" group>
                    <SegmentedControl
                        aria-label="Clone into"
                        value={cloneForm.mode}
                        onValueChange={(value) => {
                            setCloneForm((form) => ({
                                ...form,
                                mode: value as CloneFormState['mode'],
                            }))
                            setCloneErrors({})
                        }}
                        options={[
                            { value: 'new', label: 'New environment' },
                            {
                                value: 'existing',
                                label: 'Existing environment',
                            },
                        ]}
                    />
                </Field>
                {cloneForm.mode === 'new' ? (
                    <>
                        <Field
                            label="New environment name"
                            required
                            error={cloneErrors.name}
                        >
                            <TextInput
                                value={cloneForm.name}
                                onChange={(event) => {
                                    setCloneForm((form) => ({
                                        ...form,
                                        name: event.target.value,
                                    }))
                                }}
                                placeholder="staging-2"
                            />
                        </Field>
                        <Field
                            label="Kind"
                            optional
                            hint={`Blank keeps the source kind${cloneSource ? ` (${cloneSource.kind})` : ''}.`}
                        >
                            <Select
                                value={
                                    cloneForm.kind === ''
                                        ? 'same'
                                        : cloneForm.kind
                                }
                                onValueChange={(value) => {
                                    setCloneForm((form) => ({
                                        ...form,
                                        kind: value === 'same' ? '' : value,
                                    }))
                                }}
                                options={[
                                    {
                                        value: 'same',
                                        label: `Same as source${cloneSource ? ` (${cloneSource.kind})` : ''}`,
                                    },
                                    { value: 'stable', label: 'Stable' },
                                    { value: 'preview', label: 'Preview' },
                                    { value: 'ephemeral', label: 'Ephemeral' },
                                ]}
                                aria-label="New environment kind"
                            />
                        </Field>
                    </>
                ) : (
                    <Field
                        label="Fill this environment"
                        required
                        error={cloneErrors.existingEnvironmentId}
                    >
                        <Select
                            value={
                                cloneForm.existingEnvironmentId === ''
                                    ? undefined
                                    : cloneForm.existingEnvironmentId
                            }
                            onValueChange={(value) => {
                                setCloneForm((form) => ({
                                    ...form,
                                    existingEnvironmentId: value,
                                }))
                            }}
                            placeholder="Choose an environment"
                            options={environments
                                .filter((entry) => entry.id !== cloneSource?.id)
                                .map((entry) => ({
                                    value: entry.id,
                                    label: entry.name,
                                }))}
                            aria-label="Environment to fill"
                        />
                    </Field>
                )}
                <Field label="Copy" group>
                    <div className="space-y-3">
                        <Checkbox
                            checked={cloneForm.copyServices}
                            onCheckedChange={(checked) => {
                                setCloneForm((form) => ({
                                    ...form,
                                    copyServices: checked,
                                }))
                            }}
                            label="Services"
                            description="Service links into the target."
                        />
                        <Checkbox
                            checked={cloneForm.copyVariables}
                            onCheckedChange={(checked) => {
                                setCloneForm((form) => ({
                                    ...form,
                                    copyVariables: checked,
                                }))
                            }}
                            label="Variables"
                            description="Declared variables, copied sealed — values are never shown."
                        />
                        <Checkbox
                            checked={cloneForm.copyResources}
                            onCheckedChange={(checked) => {
                                setCloneForm((form) => ({
                                    ...form,
                                    copyResources: checked,
                                }))
                            }}
                            label="Resources"
                            description="Attached resources such as databases."
                        />
                    </div>
                </Field>
            </FormSheet>

            <ConfirmDialog
                open={pendingClone !== null}
                onOpenChange={(open) => {
                    if (!open) setPendingClone(null)
                }}
                title={`Clone ${pendingClone?.source.name ?? ''} to ${pendingClone?.preview.targetName ?? 'the target'}?`}
                consequence={`This creates the clone for real. The preview showed ${pendingClone === null ? '' : cloneChangeSummaryText(summarizeCloneChanges(pendingClone.preview.changes))}. Variable values stay sealed and are never shown.`}
                confirmLabel="Clone environment"
                destructive={false}
                pending={clone.pending}
                onConfirm={confirmClone}
            >
                {pendingClone !== null ? (
                    <ul className="list-disc pl-4">
                        {summarizeCloneChanges(pendingClone.preview.changes)
                            .lines.slice(0, 8)
                            .map((line) => (
                                <li key={line}>{line}</li>
                            ))}
                    </ul>
                ) : null}
            </ConfirmDialog>

            <ConfirmDialog
                open={pauseTarget !== null}
                onOpenChange={(open) => {
                    if (!open) setPauseTarget(null)
                }}
                title={
                    pauseTarget?.paused
                        ? `Resume ${pauseTarget.name}?`
                        : `Pause ${pauseTarget?.name ?? 'this environment'}?`
                }
                consequence={
                    pauseTarget === null
                        ? ''
                        : pauseConsequence(
                              pauseTarget.name,
                              !pauseTarget.paused
                          )
                }
                confirmLabel={
                    pauseTarget?.paused
                        ? `Resume ${pauseTarget.name}`
                        : `Pause ${pauseTarget?.name ?? 'environment'}`
                }
                destructive={false}
                pending={pause.pending}
                onConfirm={async () => {
                    if (pauseTarget === null) return undefined
                    await pause.mutateAsync({
                        params: {
                            projectId,
                            environmentId: pauseTarget.id,
                        },
                        body: pauseInput(!pauseTarget.paused),
                    })
                    setPauseTarget(null)
                    return undefined
                }}
            />

            <FormSheet
                open={promoteTarget !== null && !confirmingPromote}
                onOpenChange={(open) => {
                    if (!open) {
                        setPromoteTarget(null)
                        setPromoteProblem(undefined)
                    }
                }}
                title={`Promote to ${promoteTarget?.name ?? 'environment'}`}
                description="Replay a successful deployment's exact image and digest into this environment. The runtime owns the promotion ledger and the approval rule, and answers here."
                submitLabel="Review promotion"
                onSubmit={(event) => {
                    event.preventDefault()
                    previewPromote()
                }}
            >
                <InlineAlert tone="info" title="No rebuild">
                    The target receives the same artifact the named deployment
                    ran. If this environment needs approval, the promotion is
                    parked until someone approves it.
                </InlineAlert>
                <Field
                    label="Deployment ID"
                    required
                    error={promoteProblem}
                    hint="A successful deployment to replay — its ID, not a rebuild."
                >
                    <TextInput
                        mono
                        value={deploymentId}
                        onChange={(event) => {
                            setDeploymentId(event.target.value)
                            setPromoteProblem(undefined)
                        }}
                        placeholder="Deployment id"
                    />
                </Field>
                <Field
                    label="Note"
                    optional
                    hint="Kept with the promotion so the record says why."
                >
                    <Textarea
                        rows={3}
                        value={promoteNote}
                        onChange={(event) => {
                            setPromoteNote(event.target.value)
                        }}
                    />
                </Field>
            </FormSheet>

            <ConfirmDialog
                open={confirmingPromote && promoteTarget !== null}
                onOpenChange={(open) => {
                    setConfirmingPromote(open)
                    if (!open) setPromoteTarget(null)
                }}
                title={`Promote to ${promoteTarget?.name ?? 'this environment'}?`}
                consequence={`The deployment runs again in ${promoteTarget?.name ?? 'the target'} with the same image and digest${promoteTarget?.requireApproval === true ? ', where it waits for an approval' : ''}. The source keeps running.`}
                confirmLabel={`Promote to ${promoteTarget?.name ?? 'target'}`}
                destructive={false}
                pending={promote.pending}
                onConfirm={confirmPromote}
            />
        </Panel>
    )
}
