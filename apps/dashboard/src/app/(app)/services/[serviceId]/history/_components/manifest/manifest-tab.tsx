'use client'

import { Download } from 'lucide-react'
import { useEffect, useState } from 'react'

import {
    Badge,
    Button,
    CodeBlock,
    Field,
    InlineAlert,
    MonoId,
    Panel,
    ReadError,
    SkeletonCard,
    Switch,
    Textarea,
} from '@deployer/ui/dashboard'

import { useDeclaredManifest } from '@/domains/service-config/hooks'

import {
    isPlanCurrent,
    isPlanStale,
    isStalePlanError,
    planChangeRows,
    planIssuesBySeverity,
    planSummary,
    type ManifestAction,
    type ManifestIssue,
} from './manifest-plan'
import {
    useApplyManifestWithPlan,
    useManifestPreview,
} from './use-manifest-preview'

/** The action word is the label; colour only reinforces it. */
const ACTION_LABEL: Record<ManifestAction, string> = {
    create: 'Create',
    update: 'Update',
    remove: 'Remove',
    manual: 'Manual',
    unchanged: 'Unchanged',
}

const ACTION_CLASS: Record<ManifestAction, string> = {
    create: 'border-live/40 bg-live-soft text-live',
    update: 'border-primary/40 bg-muted text-foreground',
    remove: 'border-fault/40 bg-fault-soft text-fault',
    manual: 'border-input bg-card text-foreground',
    unchanged: 'text-muted-foreground',
}

function download(filename: string, text: string) {
    const url = URL.createObjectURL(new Blob([text], { type: 'text/yaml' }))
    const link = document.createElement('a')
    link.href = url
    link.download = filename
    document.body.append(link)
    link.click()
    link.remove()
    URL.revokeObjectURL(url)
}

function IssueList({ issues }: { issues: readonly ManifestIssue[] }) {
    return (
        <ul className="list-disc space-y-1 pl-4">
            {issues.map((issue, index) => (
                <li key={`${issue.path}-${String(index)}`}>
                    <span className="font-mono text-xs">{issue.path}</span>{' '}
                    {issue.message}
                </li>
            ))}
        </ul>
    )
}

export function ManifestTab({
    serviceId,
    serviceName,
}: {
    serviceId: string
    serviceName: string
}) {
    const manifest = useDeclaredManifest(serviceId)
    const preview = useManifestPreview(serviceId)
    const apply = useApplyManifestWithPlan(serviceId)
    const [draft, setDraft] = useState<string | null>(null)
    const [full, setFull] = useState(false)
    const [planText, setPlanText] = useState<string | null>(null)
    const [submittedPlanHash, setSubmittedPlanHash] = useState<string | null>(
        null
    )

    const declared = manifest.data?.text ?? ''
    const text = draft ?? declared
    const changed = text !== declared

    // Preview after a pause in typing, never on every keystroke. The timers also keep the
    // effect from setting state synchronously, so a re-render cannot feed itself.
    useEffect(() => {
        const timer = setTimeout(() => {
            setPlanText(changed ? text : null)
        }, 350)
        return () => {
            clearTimeout(timer)
        }
    }, [changed, text])

    // One preview per settled text: when the last request was for this text there is nothing to
    // do. `mutate` is stable, so the effect settles instead of looping.
    const previewMutate = preview.mutate
    const previewedText = preview.variables
    useEffect(() => {
        if (planText === null || previewedText === planText) return
        previewMutate(planText)
    }, [planText, previewedText, previewMutate])

    // A plan is current only when the server computed it for exactly the text on screen. A stale
    // plan is shown as a warning and can never gate Apply.
    const plan =
        planText === text &&
        isPlanCurrent(preview.variables, preview.data, text)
            ? preview.data
            : undefined
    const stale = isPlanStale(preview.variables, preview.data, text)
    const debouncing = planText !== text
    const conflict = apply.isError && isStalePlanError(apply.error)
    const issues =
        plan === undefined ? undefined : planIssuesBySeverity(plan.issues)
    const rows =
        plan === undefined
            ? []
            : planChangeRows(plan.changes, { includeUnchanged: full })

    // Clear the refused-hash failure only when a fresh preview actually answers it: the new plan
    // hash differs from the one the apply submitted. While an apply is still in flight there is
    // no conflict, so a preview that lands meanwhile can never detach its observer.
    const previewedPlanHash = preview.data?.planHash
    const applyReset = apply.reset
    useEffect(() => {
        if (!conflict) return
        if (
            previewedPlanHash === undefined ||
            previewedPlanHash === submittedPlanHash
        ) {
            return
        }
        applyReset()
    }, [applyReset, conflict, previewedPlanHash, submittedPlanHash])

    if (!manifest.data) {
        return manifest.isPending ? (
            <SkeletonCard lines={10} />
        ) : (
            <ReadError
                what="the manifest"
                onRetry={() => void manifest.refetch()}
            />
        )
    }

    return (
        <div className="space-y-6">
            <Panel
                title="Declared manifest"
                description="The project manifest as code, generated from live state. Secret values are never written."
                meta={<MonoId value={manifest.data.manifestHash} />}
                actions={
                    <Button
                        size="sm"
                        iconStart={<Download />}
                        onClick={() => {
                            download(`${serviceName}.deployer.yaml`, declared)
                        }}
                    >
                        Download
                    </Button>
                }
                padded
            >
                <CodeBlock
                    label="Declared manifest"
                    code={declared}
                    lang="yaml"
                    maxHeight="26rem"
                />
            </Panel>

            <Panel
                title="Plan a change"
                description="Edit the manifest and preview the plan the server computes against live state. Nothing is written until you apply it."
                meta={
                    plan === undefined ? undefined : planSummary(plan.summary)
                }
                padded
            >
                <div className="space-y-4">
                    <Field label="Edited manifest">
                        <Textarea
                            mono
                            rows={14}
                            spellCheck={false}
                            wrap="off"
                            className="whitespace-pre"
                            value={text}
                            onChange={(event) => {
                                setDraft(event.target.value)
                            }}
                        />
                    </Field>

                    {changed ? (
                        <div className="space-y-3">
                            <div className="flex flex-wrap items-center justify-between gap-3">
                                <h3 className="text-sm font-medium">Plan</h3>
                                <Switch
                                    label="Show unchanged entries"
                                    checked={full}
                                    onCheckedChange={setFull}
                                />
                            </div>

                            {debouncing ? (
                                <p className="text-muted-foreground text-sm">
                                    Updating the plan…
                                </p>
                            ) : preview.isPending ? (
                                <SkeletonCard lines={4} />
                            ) : preview.isError ? (
                                <InlineAlert
                                    tone="danger"
                                    title="The plan could not be computed"
                                    action={
                                        <Button
                                            size="sm"
                                            variant="quiet"
                                            onClick={() => {
                                                preview.mutate(text)
                                            }}
                                        >
                                            Try again
                                        </Button>
                                    }
                                >
                                    {preview.error instanceof Error
                                        ? preview.error.message
                                        : 'Nothing was applied. Try again.'}
                                </InlineAlert>
                            ) : stale ? (
                                <InlineAlert
                                    tone="warn"
                                    title="This plan was computed for an earlier edit"
                                >
                                    Preview again before applying.
                                </InlineAlert>
                            ) : plan === undefined ? (
                                <p className="text-muted-foreground text-sm">
                                    Waiting for the plan…
                                </p>
                            ) : (
                                <div className="space-y-3">
                                    {plan.noop ? (
                                        <p className="text-muted-foreground text-sm">
                                            No changes. Applying this manifest
                                            would write nothing.
                                        </p>
                                    ) : null}

                                    {issues !== undefined &&
                                    issues.errors.length > 0 ? (
                                        <InlineAlert
                                            tone="danger"
                                            title={
                                                plan.summary.errors === 1
                                                    ? '1 error blocks this plan'
                                                    : `${String(plan.summary.errors)} errors block this plan`
                                            }
                                        >
                                            <IssueList issues={issues.errors} />
                                        </InlineAlert>
                                    ) : null}

                                    {issues !== undefined &&
                                    issues.warnings.length > 0 ? (
                                        <InlineAlert
                                            tone="warn"
                                            title={
                                                issues.warnings.length === 1
                                                    ? '1 warning'
                                                    : `${String(issues.warnings.length)} warnings`
                                            }
                                        >
                                            <IssueList
                                                issues={issues.warnings}
                                            />
                                        </InlineAlert>
                                    ) : null}

                                    {issues !== undefined &&
                                    issues.infos.length > 0 ? (
                                        <InlineAlert tone="info" title="Notes">
                                            <IssueList issues={issues.infos} />
                                        </InlineAlert>
                                    ) : null}

                                    {rows.length > 0 ? (
                                        // Field NAMES only: `changes[].fields[].from/to` can hold
                                        // literal environment values, which never belong on screen.
                                        <ul className="border-border divide-border divide-y rounded-lg border">
                                            {rows.map((row) => (
                                                <li
                                                    key={row.key}
                                                    className="flex flex-wrap items-center gap-x-3 gap-y-1 px-3 py-2 text-sm"
                                                >
                                                    <Badge
                                                        className={
                                                            ACTION_CLASS[
                                                                row.action
                                                            ]
                                                        }
                                                    >
                                                        {
                                                            ACTION_LABEL[
                                                                row.action
                                                            ]
                                                        }
                                                    </Badge>
                                                    <span className="text-muted-foreground">
                                                        {row.entity}
                                                    </span>
                                                    <span className="font-mono text-xs">
                                                        {row.name}
                                                    </span>
                                                    {row.fields.length > 0 ? (
                                                        <span className="text-muted-foreground text-xs">
                                                            Fields:{' '}
                                                            {row.fields.join(
                                                                ', '
                                                            )}
                                                        </span>
                                                    ) : null}
                                                </li>
                                            ))}
                                        </ul>
                                    ) : null}

                                    {!plan.noop && rows.length === 0 ? (
                                        <p className="text-muted-foreground text-sm">
                                            Only unchanged entries. Turn on
                                            “Show unchanged entries” to list
                                            them.
                                        </p>
                                    ) : null}

                                    <div className="text-muted-foreground flex flex-wrap items-center gap-2 text-sm">
                                        <span>Plan hash</span>
                                        <MonoId
                                            value={plan.planHash}
                                            label="plan hash"
                                        />
                                    </div>
                                </div>
                            )}
                        </div>
                    ) : (
                        <p className="text-muted-foreground text-sm">
                            The edited manifest matches the declared one. Change
                            a line to preview a plan.
                        </p>
                    )}

                    {conflict ? (
                        <InlineAlert
                            tone="danger"
                            title="The manifest changed since it was previewed"
                        >
                            Preview it again and re-approve the new diff.
                        </InlineAlert>
                    ) : null}

                    <div className="flex flex-wrap items-center gap-2">
                        <Button
                            variant="primary"
                            loading={apply.pending}
                            disabled={
                                !changed ||
                                plan === undefined ||
                                plan.noop ||
                                plan.summary.errors > 0 ||
                                (issues !== undefined &&
                                    issues.errors.length > 0) ||
                                apply.pending ||
                                preview.isPending
                            }
                            onClick={() => {
                                if (plan === undefined) return
                                const submitted = text
                                setSubmittedPlanHash(plan.planHash)
                                apply.mutate(
                                    {
                                        text: submitted,
                                        expectedPlanHash: plan.planHash,
                                    },
                                    {
                                        onSuccess: () => {
                                            setDraft(null)
                                            setPlanText(null)
                                            setSubmittedPlanHash(null)
                                            preview.reset()
                                        },
                                        onError: (error) => {
                                            // The project refused the hash: preview the submitted
                                            // text so the operator sees the new plan at once.
                                            if (isStalePlanError(error)) {
                                                preview.mutate(submitted)
                                            }
                                        },
                                    }
                                )
                            }}
                        >
                            Apply manifest
                        </Button>
                        <Button
                            variant="quiet"
                            disabled={draft === null || apply.pending}
                            onClick={() => {
                                setDraft(null)
                                setPlanText(null)
                                preview.reset()
                            }}
                        >
                            Discard edits
                        </Button>
                    </div>
                    <p className="text-muted-foreground text-sm">
                        Applying the previewed plan updates the project from
                        this file. The Build and Runtime forms do not read an
                        edited manifest back yet.
                    </p>
                </div>
            </Panel>
        </div>
    )
}
