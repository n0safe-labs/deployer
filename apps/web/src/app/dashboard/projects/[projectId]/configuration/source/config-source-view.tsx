'use client'

import {
    GitBranch,
    GitCommitHorizontal,
    RotateCcw,
    ShieldAlert,
    ShieldCheck,
    TriangleAlert,
    Upload,
} from 'lucide-react'
import { useState } from 'react'
import { toast } from 'sonner'

import {
    Alert,
    AlertDescription,
    AlertTitle,
} from '@n0safe-labs/ui/components/shadcn/alert'
import { Badge } from '@n0safe-labs/ui/components/shadcn/badge'
import { Button } from '@n0safe-labs/ui/components/shadcn/button'
import {
    Card,
    CardContent,
    CardDescription,
    CardHeader,
    CardTitle,
} from '@n0safe-labs/ui/components/shadcn/card'
import { Separator } from '@n0safe-labs/ui/components/shadcn/separator'

import { InlineError } from '@/app/dashboard/projects/_components/workload/WorkloadStates'
import { PageSkeleton } from '@/components/dashboard'
import {
    CONFIG_SOURCE_PROCEDURES,
    type ConfigApplyResult,
    type ConfigCommit,
    type ConfigDiffEntry,
    type ConfigPlan,
} from '@/domains/config-source/contract'
import {
    useApplyConfigCommit,
    useConfigSourceDiff,
    useConfigSourceHistory,
    useConfigSourcePlan,
    useConfigSourceStatus,
    useRollbackConfigCommit,
} from '@/domains/config-source/hooks'
import { useProjectCan } from '@/lib/access/project-permissions'
import { getErrorMessage, isDefinedORPCError } from '@/lib/orpc/typed-errors'
import { AuthDashboardProjectsProjectIdConfigurationSource } from '@/routes'
import { useParams } from '@/routes/hooks'

import { ResolvedDependencyGraphPanel } from './_components/dependency-graph'
import {
    FileManagedBadge,
    ManagedFieldLock,
} from './_components/managed-field-lock'
import {
    SYNC_STATUS_META,
    formatCommitTime,
    isConfigSourceProcedureMissing,
    summarizePlan,
} from './_utils/config-source'

import type { ReactNode } from 'react'

/**
 * Project settings → Configuration source (FEAT-160, PROJ-029, PROJ-164).
 *
 * The repository is the desired state; the live rows are what runs. This page
 * reads both, plans a commit, and only then mutates: apply and rollback always
 * carry the plan hash the preview produced, so what the operator reviewed is
 * what gets applied.
 *
 * Every rendered value is server data. When the API does not serve the
 * procedures yet the page names the gap and applies nothing.
 */
export function DashboardProjectConfigurationSourceView() {
    const { projectId } = useParams(
        AuthDashboardProjectsProjectIdConfigurationSource
    )
    const canWrite = useProjectCan(projectId, 'project:write')

    const statusQuery = useConfigSourceStatus(projectId)
    const historyQuery = useConfigSourceHistory(projectId)
    const [selectedSha, setSelectedSha] = useState<string | null>(null)
    const planQuery = useConfigSourcePlan(projectId, selectedSha)
    const diffQuery = useConfigSourceDiff(projectId, selectedSha)

    const applyMutation = useApplyConfigCommit()
    const rollbackMutation = useRollbackConfigCommit()
    const [lastResult, setLastResult] = useState<ConfigApplyResult | null>(null)

    if (statusQuery.isLoading) {
        return (
            <PageSkeleton
                blocks={4}
                withStrip={false}
                label="Loading configuration source"
            />
        )
    }

    if (
        statusQuery.error &&
        isConfigSourceProcedureMissing(statusQuery.error)
    ) {
        return <ConfigSourceGap />
    }

    if (statusQuery.error) {
        return (
            <InlineError
                title="Could not load the configuration source"
                error={statusQuery.error}
                onRetry={() => {
                    void statusQuery.refetch()
                }}
            />
        )
    }

    const status = statusQuery.data
    if (!status) {
        return (
            <InlineError
                title="Configuration source unavailable"
                error={new Error('The API returned no configuration source.')}
                onRetry={() => {
                    void statusQuery.refetch()
                }}
            />
        )
    }

    const repository = status.repository
    const current = status.currentCommit
    const sync = repository ? SYNC_STATUS_META[repository.syncStatus] : null
    const plan = planQuery.data
    const diffs = diffQuery.data?.entries ?? []

    const runApply = () => {
        if (!plan) return
        applyMutation.mutate(
            {
                projectId,
                commit: plan.commit.sha,
                planHash: plan.planHash,
            },
            {
                onSuccess: (result) => {
                    setLastResult(result)
                    if (result.status === 'applied') {
                        toast.success(`Applied ${result.commit.slice(0, 7)}`)
                    } else {
                        toast.error(result.reason ?? 'The apply was refused')
                    }
                },
                onError: (error) => {
                    toast.error(getErrorMessage(error))
                },
            }
        )
    }

    const runRollback = (toCommit: string) => {
        if (!plan) return
        rollbackMutation.mutate(
            { projectId, toCommit, planHash: plan.planHash },
            {
                onSuccess: (result) => {
                    setLastResult(result)
                    if (result.status === 'applied') {
                        toast.success(`Rolled back to ${toCommit.slice(0, 7)}`)
                    } else {
                        toast.error(result.reason ?? 'The rollback was refused')
                    }
                },
                onError: (error) => {
                    toast.error(getErrorMessage(error))
                },
            }
        )
    }

    const busy = applyMutation.isPending || rollbackMutation.isPending
    /**
     * Rollback is "apply an earlier commit", so it only means something when the
     * previewed commit is not the one the live state already runs. Selecting the
     * head must not offer a rollback to itself.
     */
    const canRollback =
        plan !== undefined &&
        current !== null &&
        plan.commit.sha !== current.sha

    return (
        <div className="space-y-6">
            {/* Context-first header: identity + the one status sentence. */}
            <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="space-y-1">
                    <h2 className="text-lg font-semibold">
                        Configuration source
                    </h2>
                    <p className="text-muted-foreground text-sm">
                        {repository
                            ? `${repository.provider} · ${repository.branch} · ${repository.path}`
                            : 'No repository is connected to this project yet.'}
                    </p>
                    <p className="flex flex-wrap items-center gap-2 text-sm">
                        {sync ? (
                            <Badge variant={sync.tone}>{sync.label}</Badge>
                        ) : null}
                        {current ? (
                            <span className="text-muted-foreground">
                                Live at <CommitSha sha={current.shortSha} /> by{' '}
                                {current.authorName} ·{' '}
                                {formatCommitTime(current.committedAt)}
                            </span>
                        ) : (
                            <span className="text-muted-foreground">
                                The live state is not backed by a commit.
                            </span>
                        )}
                    </p>
                </div>
            </div>

            {status.drift.detected ? (
                <Alert variant="destructive">
                    <TriangleAlert aria-hidden />
                    <AlertTitle>Live configuration has drifted</AlertTitle>
                    <AlertDescription>
                        <p>{status.drift.summary}</p>
                        <p className="mt-1">
                            {status.drift.entries.length} field
                            {status.drift.entries.length === 1 ? '' : 's'}{' '}
                            differ from the desired state. The file is the
                            source of truth; review the diff below before
                            applying.
                        </p>
                    </AlertDescription>
                </Alert>
            ) : null}

            {lastResult ? <OperationResultBanner result={lastResult} /> : null}

            <Card>
                <CardHeader>
                    <CardTitle className="flex items-center gap-2">
                        <GitBranch aria-hidden className="size-4" />
                        Repository source
                    </CardTitle>
                    <CardDescription>
                        Desired state read from the repository at the synced
                        commit.
                    </CardDescription>
                </CardHeader>
                <CardContent>
                    {repository ? (
                        <dl className="grid gap-2 text-sm sm:grid-cols-2">
                            <Field label="Provider">
                                {repository.provider}
                            </Field>
                            <Field label="Branch">
                                <span className="inline-flex items-center gap-2 font-mono text-xs">
                                    {repository.branch}
                                    <FileManagedBadge
                                        source={repository.path}
                                    />
                                </span>
                            </Field>
                            <Field label="Remote">
                                <span className="font-mono text-xs break-all">
                                    {repository.url}
                                </span>
                            </Field>
                            <Field label="Layout root">{repository.path}</Field>
                            <Field label="Last synced">
                                {repository.lastSyncedAt
                                    ? formatCommitTime(repository.lastSyncedAt)
                                    : 'never'}
                            </Field>
                            <Field label="Live revision">
                                {status.liveRevisionId ?? 'not recorded'}
                            </Field>
                        </dl>
                    ) : (
                        <p className="text-muted-foreground text-sm">
                            Nothing to diff or apply until a repository is
                            connected. This page does not invent one.
                        </p>
                    )}
                </CardContent>
            </Card>

            <Card>
                <CardHeader>
                    <CardTitle>Managed by file</CardTitle>
                    <CardDescription>
                        Fields the repository owns. The API refuses edits to
                        them from the UI; change the file and apply a commit.
                    </CardDescription>
                </CardHeader>
                <CardContent>
                    {status.managedFields.length > 0 ? (
                        <div className="space-y-2">
                            {status.managedFields.map((managed) => (
                                <ManagedFieldLock
                                    key={`${managed.source}:${managed.field}`}
                                    field={managed.field}
                                    source={managed.source}
                                />
                            ))}
                        </div>
                    ) : (
                        <p className="text-muted-foreground text-sm">
                            No field is locked by the file yet.
                        </p>
                    )}
                </CardContent>
            </Card>

            <Card>
                <CardHeader>
                    <CardTitle className="flex items-center gap-2">
                        <GitCommitHorizontal aria-hidden className="size-4" />
                        History
                    </CardTitle>
                    <CardDescription>
                        Newest first. Select a commit to diff and plan it.
                    </CardDescription>
                </CardHeader>
                <CardContent>
                    <CommitHistory
                        query={historyQuery}
                        selectedSha={selectedSha}
                        onSelect={(sha) => {
                            setSelectedSha(sha)
                            setLastResult(null)
                        }}
                    />
                </CardContent>
            </Card>

            <Card>
                <CardHeader>
                    <CardTitle>Diff vs live</CardTitle>
                    <CardDescription>
                        {diffQuery.data
                            ? `From ${diffQuery.data.base?.slice(0, 7) ?? 'live'} to ${diffQuery.data.target.slice(0, 7)}`
                            : 'Changes the selected commit would make.'}
                    </CardDescription>
                </CardHeader>
                <CardContent>
                    {diffQuery.isLoading ? (
                        <p className="text-muted-foreground text-sm">
                            Reading the diff…
                        </p>
                    ) : diffQuery.error ? (
                        <ReadError
                            error={diffQuery.error}
                            onRetry={() => {
                                void diffQuery.refetch()
                            }}
                        />
                    ) : diffs.length > 0 ? (
                        <ul className="space-y-2">
                            {diffs.map((entry) => (
                                <DiffRow
                                    key={`${entry.kind}:${entry.field}`}
                                    entry={entry}
                                />
                            ))}
                        </ul>
                    ) : (
                        <p className="text-muted-foreground text-sm">
                            No difference between the commit and the live state.
                        </p>
                    )}
                </CardContent>
            </Card>

            <Card>
                <CardHeader>
                    <CardTitle>Plan preview</CardTitle>
                    <CardDescription>
                        Dry run for{' '}
                        {plan ? (
                            <CommitSha sha={plan.commit.shortSha} />
                        ) : (
                            'the synced head'
                        )}
                        . Nothing is written until you apply this exact plan.
                    </CardDescription>
                </CardHeader>
                <CardContent className="space-y-4">
                    {planQuery.isLoading ? (
                        <p className="text-muted-foreground text-sm">
                            Building the plan…
                        </p>
                    ) : planQuery.error ? (
                        <ReadError
                            error={planQuery.error}
                            onRetry={() => {
                                void planQuery.refetch()
                            }}
                        />
                    ) : plan ? (
                        <>
                            <p className="text-muted-foreground text-sm">
                                {summarizePlan(plan)} · plan{' '}
                                <span className="font-mono text-xs">
                                    {plan.planHash.slice(0, 12)}
                                </span>
                            </p>

                            <div className="space-y-2">
                                {plan.actions.length > 0 ? (
                                    plan.actions.map((action) => (
                                        <PlanActionRow
                                            key={action.id}
                                            action={action}
                                        />
                                    ))
                                ) : (
                                    <p className="text-muted-foreground text-sm">
                                        The commit changes nothing.
                                    </p>
                                )}
                            </div>

                            <Separator />

                            <div className="space-y-2">
                                <p className="text-sm font-medium">
                                    Resolved dependencies (PROJ-164)
                                </p>
                                <ResolvedDependencyGraphPanel
                                    graph={plan.dependencies}
                                />
                            </div>

                            <Separator />

                            <div className="flex flex-wrap gap-2">
                                <Button
                                    type="button"
                                    onClick={runApply}
                                    disabled={!canWrite || busy}
                                    title={
                                        canWrite
                                            ? undefined
                                            : 'Your project role cannot change configuration'
                                    }
                                >
                                    <Upload aria-hidden />
                                    {applyMutation.isPending
                                        ? 'Applying…'
                                        : `Apply ${plan.commit.shortSha}`}
                                </Button>
                                {canRollback ? (
                                    <Button
                                        type="button"
                                        variant="outline"
                                        onClick={() => {
                                            runRollback(plan.commit.sha)
                                        }}
                                        disabled={!canWrite || busy}
                                    >
                                        <RotateCcw aria-hidden />
                                        {rollbackMutation.isPending
                                            ? 'Rolling back…'
                                            : `Roll back to ${plan.commit.shortSha}`}
                                    </Button>
                                ) : null}
                            </div>
                        </>
                    ) : null}
                </CardContent>
            </Card>
        </div>
    )
}

function Field({ label, children }: { label: string; children: ReactNode }) {
    return (
        <div>
            <dt className="text-muted-foreground text-xs">{label}</dt>
            <dd>{children}</dd>
        </div>
    )
}

function CommitSha({ sha }: { sha: string }) {
    return <span className="font-mono text-xs">{sha}</span>
}

function CommitHistory({
    query,
    selectedSha,
    onSelect,
}: {
    query: ReturnType<typeof useConfigSourceHistory>
    selectedSha: string | null
    onSelect: (sha: string) => void
}) {
    if (query.isLoading) {
        return (
            <p className="text-muted-foreground text-sm">
                Reading commit history…
            </p>
        )
    }
    if (query.error) {
        return (
            <ReadError
                error={query.error}
                onRetry={() => {
                    void query.refetch()
                }}
            />
        )
    }

    const commits = query.data?.commits ?? []
    if (commits.length === 0) {
        return (
            <p className="text-muted-foreground text-sm">
                The repository has no commits the API can show.
            </p>
        )
    }

    return (
        <ul className="divide-y">
            {commits.map((commit) => (
                <li key={commit.sha}>
                    <button
                        type="button"
                        onClick={() => {
                            onSelect(commit.sha)
                        }}
                        aria-pressed={selectedSha === commit.sha}
                        className="hover:bg-muted/50 aria-pressed:bg-muted flex w-full flex-wrap items-center justify-between gap-2 px-1 py-2 text-left"
                    >
                        <span className="min-w-0 space-y-0.5">
                            <span className="block truncate text-sm">
                                {commit.message}
                            </span>
                            <span className="text-muted-foreground block text-xs">
                                {commit.authorName} ·{' '}
                                {formatCommitTime(commit.committedAt)}
                            </span>
                        </span>
                        <span className="flex shrink-0 items-center gap-2">
                            <SignatureBadge commit={commit} />
                            <CommitSha sha={commit.shortSha} />
                        </span>
                    </button>
                </li>
            ))}
        </ul>
    )
}

function SignatureBadge({ commit }: { commit: ConfigCommit }) {
    if (commit.verified) {
        return (
            <Badge variant="success-subtle" className="gap-1">
                <ShieldCheck aria-hidden />
                verified
            </Badge>
        )
    }
    if (commit.signed) {
        return (
            <Badge variant="warning-subtle" className="gap-1">
                <ShieldAlert aria-hidden />
                signed
            </Badge>
        )
    }
    return <Badge variant="neutral">unsigned</Badge>
}

function DiffRow({ entry }: { entry: ConfigDiffEntry }) {
    return (
        <li className="rounded-md border px-3 py-2 text-xs">
            <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="font-mono">{entry.field}</span>
                <Badge
                    variant={
                        entry.kind === 'added'
                            ? 'success-subtle'
                            : entry.kind === 'removed'
                              ? 'danger-subtle'
                              : 'warning-subtle'
                    }
                >
                    {entry.kind}
                </Badge>
            </div>
            <p className="text-muted-foreground mt-1">
                <span className="font-mono">{entry.live ?? '∅'}</span> →{' '}
                <span className="font-mono">{entry.commit ?? '∅'}</span>
            </p>
        </li>
    )
}

function PlanActionRow({ action }: { action: ConfigPlan['actions'][number] }) {
    return (
        <div className="rounded-md border px-3 py-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-sm">
                    <span className="text-muted-foreground font-mono text-xs">
                        {action.resource}
                    </span>{' '}
                    {action.summary}
                </span>
                <Badge
                    variant={
                        action.verb === 'create'
                            ? 'success-subtle'
                            : action.verb === 'delete'
                              ? 'danger-subtle'
                              : action.verb === 'update'
                                ? 'warning-subtle'
                                : 'neutral'
                    }
                >
                    {action.verb}
                </Badge>
            </div>
            {action.changes.length > 0 ? (
                <ul className="text-muted-foreground mt-1 space-y-0.5 text-xs">
                    {action.changes.map((change) => (
                        <li key={change.field} className="font-mono">
                            {change.field}:{' '}
                            {change.secret ? '••••' : (change.from ?? '∅')} →{' '}
                            {change.secret ? '••••' : (change.to ?? '∅')}
                        </li>
                    ))}
                </ul>
            ) : null}
        </div>
    )
}

function OperationResultBanner({ result }: { result: ConfigApplyResult }) {
    const applied = result.status === 'applied'
    return (
        <Alert variant={applied ? 'default' : 'destructive'}>
            <AlertTitle>
                {applied
                    ? 'Applied'
                    : result.status === 'refused'
                      ? 'Refused'
                      : 'Failed'}
                <span className="ml-2 font-mono text-xs">
                    {result.commit.slice(0, 7)}
                </span>
            </AlertTitle>
            <AlertDescription>
                {result.appliedAt
                    ? `At ${formatCommitTime(result.appliedAt)}. `
                    : ''}
                {result.reason ?? 'The API accepted the operation.'}
            </AlertDescription>
        </Alert>
    )
}

function ReadError({
    error,
    onRetry,
}: {
    error: unknown
    onRetry: () => void
}) {
    if (isConfigSourceProcedureMissing(error)) {
        return (
            <p className="text-muted-foreground text-sm">
                This read needs the config-source procedures, which the API does
                not serve yet.
            </p>
        )
    }
    return (
        <div className="space-y-2">
            <p className="text-muted-foreground text-sm">
                {isDefinedORPCError(error)
                    ? getErrorMessage(error)
                    : 'The read failed.'}
            </p>
            <Button type="button" size="sm" variant="outline" onClick={onRetry}>
                Retry
            </Button>
        </div>
    )
}

function ConfigSourceGap() {
    return (
        <Alert>
            <TriangleAlert aria-hidden />
            <AlertTitle>Config repository backend is not available</AlertTitle>
            <AlertDescription>
                <p>
                    This surface is wired to the planned procedures below, but
                    the API does not serve them yet (FEAT-160 backend). Nothing
                    was applied, and no repository state is invented.
                </p>
                <ul className="mt-2 space-y-0.5 font-mono text-xs">
                    {CONFIG_SOURCE_PROCEDURES.map((procedure) => (
                        <li key={procedure}>{procedure}</li>
                    ))}
                </ul>
            </AlertDescription>
        </Alert>
    )
}
