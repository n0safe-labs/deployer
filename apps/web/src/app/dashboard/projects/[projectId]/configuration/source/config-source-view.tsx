'use client'

import {
    GitBranch,
    GitCommitHorizontal,
    RotateCcw,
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

import type {
    ConfigApplyResult,
    ConfigRepoProjectPlan,
    ConfigRevision,
    ConfigRollbackResult,
} from '@deployer/project-contracts'

import { InlineError } from '@/app/dashboard/projects/_components/workload/WorkloadStates'
import { PageSkeleton } from '@/components/dashboard'
import { useIsPlatformAdmin } from '@/lib/access/platform-role'
import { getErrorMessage, isDefinedORPCError } from '@/lib/orpc/typed-errors'
import { AuthDashboardProjectsProjectIdConfigurationSource } from '@/routes'
import { useParams } from '@/routes/hooks'

import { ManagedFieldLock } from './_components/managed-field-lock'
import {
    useApplyConfigCommit,
    useConfigRepoDrift,
    useConfigRepoHistory,
    useConfigRepoManaged,
    useConfigRepoPlan,
    useConfigRepoStatus,
    useRollbackConfigCommit,
} from './_hooks/use-config-repo'
import {
    driftForProject,
    formatCommitTime,
    isConfigRepoProcedureMissing,
    planForProject,
    summarizePlan,
} from './_utils/config-repo'

import type { ReactNode } from 'react'

/**
 * Project settings → Configuration source.
 *
 * The config repository is platform-wide (`configRepo.*`): one commit describes
 * every project it declares. This screen shows THIS project's slice of the
 * plan, the drift and the managed-field lock, and applies the exact repo plan
 * hash the preview produced.
 *
 * Apply/rollback are operator work (a commit can change every project), so the
 * buttons are gated on the platform role; the API enforces the same rule.
 */
export function DashboardProjectConfigurationSourceView() {
    const { projectId } = useParams(
        AuthDashboardProjectsProjectIdConfigurationSource
    )
    const isOperator = useIsPlatformAdmin()

    const statusQuery = useConfigRepoStatus()
    const historyQuery = useConfigRepoHistory()
    const managedQuery = useConfigRepoManaged()
    const [selectedSha, setSelectedSha] = useState<string | null>(null)
    const planQuery = useConfigRepoPlan(selectedSha)
    const driftQuery = useConfigRepoDrift(selectedSha)

    const applyMutation = useApplyConfigCommit()
    const rollbackMutation = useRollbackConfigCommit()
    const [lastResult, setLastResult] = useState<ResultBanner | null>(null)

    if (statusQuery.isLoading) {
        return (
            <PageSkeleton
                blocks={4}
                withStrip={false}
                label="Loading configuration source"
            />
        )
    }

    if (statusQuery.error && isConfigRepoProcedureMissing(statusQuery.error)) {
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

    const plan = planQuery.data
    const projectPlan = planForProject(plan, projectId)
    const projectDrift = driftForProject(driftQuery.data, projectId)
    const projectName = projectPlan?.project ?? projectDrift?.project ?? null
    const revisions = historyQuery.data?.revisions ?? []
    const liveRevision = revisions[0] ?? null
    const managed = (managedQuery.data?.resources ?? []).filter(
        (entry) => projectName !== null && entry.project === projectName
    )
    const head = status.head

    const refetchAll = () => {
        void statusQuery.refetch()
        void historyQuery.refetch()
        void managedQuery.refetch()
        void planQuery.refetch()
        void driftQuery.refetch()
    }

    const runApply = () => {
        if (!plan) return
        applyMutation.mutate(
            { commit: plan.commit, planHash: plan.planHash },
            {
                onSuccess: (result) => {
                    setLastResult({ kind: 'apply', result })
                    if (result.applied) {
                        toast.success(`Applied ${result.commit.slice(0, 7)}`)
                    } else {
                        toast.info('That commit is already applied')
                    }
                    refetchAll()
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
            { toCommit, planHash: plan.planHash },
            {
                onSuccess: (result) => {
                    setLastResult({ kind: 'rollback', result })
                    toast.success(`Rolled back to ${toCommit.slice(0, 7)}`)
                    refetchAll()
                },
                onError: (error) => {
                    toast.error(getErrorMessage(error))
                },
            }
        )
    }

    const busy = applyMutation.isPending || rollbackMutation.isPending
    const canRollback =
        selectedSha !== null &&
        revisions.some((revision) => revision.commit === selectedSha)

    return (
        <div className="space-y-6">
            <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="space-y-1">
                    <h2 className="text-lg font-semibold">
                        Configuration source
                    </h2>
                    <p className="text-muted-foreground text-sm">
                        {status.remoteUrl ??
                            'No config-repository remote is configured.'}
                    </p>
                    <p className="flex flex-wrap items-center gap-2 text-sm">
                        {status.dirty ? (
                            <Badge variant="danger-subtle">
                                working tree dirty
                            </Badge>
                        ) : null}
                        {liveRevision ? (
                            <span className="text-muted-foreground">
                                Live at <CommitSha sha={liveRevision.commit} />{' '}
                                · {liveRevision.operation} by{' '}
                                {liveRevision.appliedBy ?? 'unknown'} ·{' '}
                                {formatCommitTime(liveRevision.appliedAt)}
                            </span>
                        ) : (
                            <span className="text-muted-foreground">
                                No applied revision yet.
                            </span>
                        )}
                    </p>
                </div>
            </div>

            {projectDrift && projectDrift.changes.length > 0 ? (
                <Alert variant="destructive">
                    <TriangleAlert aria-hidden />
                    <AlertTitle>Live configuration has drifted</AlertTitle>
                    <AlertDescription>
                        {projectDrift.changes.length} change
                        {projectDrift.changes.length === 1 ? '' : 's'} between
                        the applied file and live state. The file is the source
                        of truth; review the plan below before applying.
                    </AlertDescription>
                </Alert>
            ) : null}

            {lastResult ? <OperationResultBanner last={lastResult} /> : null}

            <Card>
                <CardHeader>
                    <CardTitle className="flex items-center gap-2">
                        <GitBranch aria-hidden className="size-4" />
                        Repository source
                    </CardTitle>
                    <CardDescription>
                        One repository describes every project it declares;
                        values below are the repository head.
                    </CardDescription>
                </CardHeader>
                <CardContent>
                    <dl className="grid gap-2 text-sm sm:grid-cols-2">
                        <Field label="Remote">
                            <span className="font-mono text-xs break-all">
                                {status.remoteUrl ?? 'not configured'}
                            </span>
                        </Field>
                        <Field label="Head commit">
                            {head ? (
                                <span className="flex items-center gap-2">
                                    <CommitSha sha={head.sha} />
                                    <span className="text-muted-foreground truncate">
                                        {head.subject}
                                    </span>
                                </span>
                            ) : (
                                'no commits'
                            )}
                        </Field>
                        <Field label="Applied revisions">
                            {status.revisionCount}
                        </Field>
                        <Field label="Trust policy">
                            {describeTrustPolicy(status.policy)}
                        </Field>
                    </dl>
                </CardContent>
            </Card>

            <Card>
                <CardHeader>
                    <CardTitle>Managed by file</CardTitle>
                    <CardDescription>
                        Fields the applied files own. The API refuses edits to
                        them from the UI; change the file and apply a commit.
                    </CardDescription>
                </CardHeader>
                <CardContent>
                    {managed.length > 0 ? (
                        <div className="space-y-2">
                            {managed.map((entry) => (
                                <ManagedFieldLock
                                    key={`${entry.resource}:${entry.name}`}
                                    resource={entry.resource}
                                    name={entry.name}
                                    fields={entry.fields}
                                />
                            ))}
                        </div>
                    ) : (
                        <p className="text-muted-foreground text-sm">
                            {projectName
                                ? 'No field is locked by the file yet.'
                                : 'This project is not described by the applied file.'}
                        </p>
                    )}
                </CardContent>
            </Card>

            <Card>
                <CardHeader>
                    <CardTitle className="flex items-center gap-2">
                        <GitCommitHorizontal aria-hidden className="size-4" />
                        Revision history
                    </CardTitle>
                    <CardDescription>
                        Newest first. Select a commit to plan it or roll back to
                        it.
                    </CardDescription>
                </CardHeader>
                <CardContent>
                    <RevisionHistory
                        revisions={revisions}
                        isLoading={historyQuery.isLoading}
                        error={historyQuery.error}
                        onRetry={() => {
                            void historyQuery.refetch()
                        }}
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
                    <CardTitle>Drift vs live</CardTitle>
                    <CardDescription>
                        {driftQuery.data
                            ? `At ${driftQuery.data.commit.slice(0, 7)}`
                            : 'Live state compared with the selected commit.'}
                    </CardDescription>
                </CardHeader>
                <CardContent>
                    {driftQuery.isLoading ? (
                        <p className="text-muted-foreground text-sm">
                            Reading the drift…
                        </p>
                    ) : driftQuery.error ? (
                        <ReadError
                            error={driftQuery.error}
                            onRetry={() => {
                                void driftQuery.refetch()
                            }}
                        />
                    ) : projectDrift && projectDrift.changes.length > 0 ? (
                        <ul className="space-y-2">
                            {projectDrift.changes.map((change) => (
                                <li
                                    key={`${change.entity}:${change.name}:${change.action}`}
                                    className="flex flex-wrap items-center justify-between gap-2 rounded-md border px-3 py-2 text-xs"
                                >
                                    <span className="font-mono">
                                        {change.entity}:{change.name}
                                    </span>
                                    <span className="flex items-center gap-2">
                                        <span className="text-muted-foreground">
                                            {change.fields.join(', ')}
                                        </span>
                                        <Badge variant="warning-subtle">
                                            {change.action}
                                        </Badge>
                                    </span>
                                </li>
                            ))}
                        </ul>
                    ) : (
                        <p className="text-muted-foreground text-sm">
                            No drift for this project at this commit.
                        </p>
                    )}
                </CardContent>
            </Card>

            <Card>
                <CardHeader>
                    <CardTitle>Plan preview</CardTitle>
                    <CardDescription>
                        Dry run for{' '}
                        <CommitSha
                            sha={plan?.commit ?? selectedSha ?? 'the head'}
                        />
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
                                {summarizePlan(projectPlan)} · plan{' '}
                                <span className="font-mono text-xs">
                                    {plan.planHash.slice(0, 12)}
                                </span>
                            </p>

                            {plan.errors.length > 0 ? (
                                <ul className="space-y-1 text-xs">
                                    {plan.errors.map((issue) => (
                                        <li
                                            key={`${issue.file}:${issue.message}`}
                                            className="text-destructive font-mono"
                                        >
                                            {issue.file}: {issue.message}
                                        </li>
                                    ))}
                                </ul>
                            ) : null}

                            <PlanChanges plan={projectPlan} />

                            {projectPlan?.preview ? (
                                <>
                                    <Separator />
                                    <PreviewNodes plan={projectPlan} />
                                </>
                            ) : null}

                            <Separator />

                            <div className="flex flex-wrap gap-2">
                                <Button
                                    type="button"
                                    onClick={runApply}
                                    disabled={!isOperator || busy}
                                    title={
                                        isOperator
                                            ? undefined
                                            : 'Only a platform operator may apply a config commit'
                                    }
                                >
                                    <Upload aria-hidden />
                                    {applyMutation.isPending
                                        ? 'Applying…'
                                        : `Apply ${plan.commit.slice(0, 7)}`}
                                </Button>
                                {canRollback ? (
                                    <Button
                                        type="button"
                                        variant="outline"
                                        onClick={() => {
                                            if (selectedSha) {
                                                runRollback(selectedSha)
                                            }
                                        }}
                                        disabled={!isOperator || busy}
                                        title={
                                            isOperator
                                                ? undefined
                                                : 'Only a platform operator may roll back configuration'
                                        }
                                    >
                                        <RotateCcw aria-hidden />
                                        {rollbackMutation.isPending
                                            ? 'Rolling back…'
                                            : `Roll back to ${selectedSha.slice(0, 7)}`}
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

type ResultBanner =
    | { kind: 'apply'; result: ConfigApplyResult }
    | { kind: 'rollback'; result: ConfigRollbackResult }

function describeTrustPolicy(policy: {
    trustedSigners: readonly string[]
    trustedAuthors: readonly string[]
    allowUntrusted: boolean
}): string {
    if (policy.allowUntrusted) return 'open (untrusted allowed)'
    const parts = [
        policy.trustedSigners.length > 0
            ? `${String(policy.trustedSigners.length)} trusted signer(s)`
            : null,
        policy.trustedAuthors.length > 0
            ? `${String(policy.trustedAuthors.length)} trusted author(s)`
            : null,
    ].filter((part): part is string => part !== null)
    return parts.length > 0 ? parts.join(' · ') : 'nothing is trusted'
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
    return <span className="font-mono text-xs">{sha.slice(0, 7)}</span>
}

function PlanChanges({ plan }: { plan: ConfigRepoProjectPlan | null }) {
    if (!plan) {
        return (
            <p className="text-muted-foreground text-sm">
                This project is not described by the selected commit.
            </p>
        )
    }
    if (plan.changes.length === 0) {
        return (
            <p className="text-muted-foreground text-sm">
                The commit changes nothing for this project.
            </p>
        )
    }
    return (
        <ul className="space-y-2">
            {plan.changes
                .filter((change) => change.action !== 'unchanged')
                .map((change) => (
                    <li
                        key={`${change.entity}:${change.name}:${change.action}`}
                        className="flex flex-wrap items-center justify-between gap-2 rounded-md border px-3 py-2 text-xs"
                    >
                        <span className="font-mono">
                            {change.entity}:{change.name}
                        </span>
                        <span className="flex items-center gap-2">
                            <span className="text-muted-foreground">
                                {change.fields
                                    .map((entry) => entry.field)
                                    .join(', ')}
                            </span>
                            <Badge variant={actionTone(change.action)}>
                                {change.action}
                            </Badge>
                        </span>
                    </li>
                ))}
        </ul>
    )
}

function actionTone(
    action: ConfigRepoProjectPlan['changes'][number]['action']
) {
    if (action === 'create') return 'success-subtle' as const
    if (action === 'remove') return 'danger-subtle' as const
    if (action === 'update') return 'warning-subtle' as const
    return 'neutral' as const
}

function PreviewNodes({ plan }: { plan: ConfigRepoProjectPlan }) {
    const roots = plan.preview?.roots ?? []
    if (roots.length === 0) {
        return (
            <p className="text-muted-foreground text-sm">
                The plan resolved no preview topology.
            </p>
        )
    }
    return (
        <div className="space-y-2">
            <p className="text-sm font-medium">
                Resolved preview topology (PROJ-164)
            </p>
            <ul className="space-y-1 text-xs">
                {roots.map((root) => (
                    <li
                        key={root.service}
                        className="rounded-md border px-3 py-2"
                    >
                        <span className="font-mono">{root.service}</span>
                        <ul className="text-muted-foreground mt-1 space-y-0.5">
                            {root.nodes.map((node) => (
                                <li
                                    key={`${node.path}:${node.service}`}
                                    className="flex flex-wrap items-center gap-2"
                                >
                                    <Badge variant="info-subtle">
                                        {node.resolution}
                                    </Badge>
                                    <span className="font-mono">
                                        {node.service}
                                    </span>
                                    {node.targetEnvironment ? (
                                        <span>→ {node.targetEnvironment}</span>
                                    ) : null}
                                </li>
                            ))}
                        </ul>
                    </li>
                ))}
            </ul>
        </div>
    )
}

function RevisionHistory({
    revisions,
    isLoading,
    error,
    onRetry,
    selectedSha,
    onSelect,
}: {
    revisions: readonly ConfigRevision[]
    isLoading: boolean
    error: unknown
    onRetry: () => void
    selectedSha: string | null
    onSelect: (sha: string) => void
}) {
    if (isLoading) {
        return (
            <p className="text-muted-foreground text-sm">
                Reading revision history…
            </p>
        )
    }
    if (error) {
        return <ReadError error={error} onRetry={onRetry} />
    }
    if (revisions.length === 0) {
        return (
            <p className="text-muted-foreground text-sm">
                No commit has been applied yet.
            </p>
        )
    }

    return (
        <ul className="divide-y">
            {revisions.map((revision) => (
                <li key={revision.id}>
                    <button
                        type="button"
                        onClick={() => {
                            onSelect(revision.commit)
                        }}
                        aria-pressed={selectedSha === revision.commit}
                        className="hover:bg-muted/50 aria-pressed:bg-muted flex w-full flex-wrap items-center justify-between gap-2 px-1 py-2 text-left"
                    >
                        <span className="min-w-0 space-y-0.5">
                            <span className="block truncate font-mono text-sm">
                                {revision.commit.slice(0, 7)}
                                {revision.rollbackOf ? (
                                    <span className="text-muted-foreground">
                                        {' '}
                                        replayed from{' '}
                                        {revision.rollbackOf.slice(0, 7)}
                                    </span>
                                ) : null}
                            </span>
                            <span className="text-muted-foreground block text-xs">
                                {revision.authorName} ·{' '}
                                {formatCommitTime(revision.appliedAt)}
                            </span>
                        </span>
                        <span className="flex shrink-0 items-center gap-2">
                            <Badge
                                variant={
                                    revision.operation === 'rollback'
                                        ? 'warning-subtle'
                                        : 'success-subtle'
                                }
                            >
                                {revision.operation}
                            </Badge>
                            <CommitSha sha={revision.commit} />
                        </span>
                    </button>
                </li>
            ))}
        </ul>
    )
}

function OperationResultBanner({ last }: { last: ResultBanner }) {
    const { result } = last
    return (
        <Alert variant={result.applied ? 'default' : 'destructive'}>
            <AlertTitle>
                {result.applied ? 'Applied' : 'Refused'}
                <span className="ml-2 font-mono text-xs">
                    {result.commit.slice(0, 7)}
                </span>
            </AlertTitle>
            <AlertDescription>
                {result.appliedAt
                    ? `At ${formatCommitTime(result.appliedAt)}. `
                    : ''}
                {result.projects.length === 0
                    ? 'No project needed a write.'
                    : `${String(
                          result.projects.reduce(
                              (total, project) =>
                                  total + project.applied.length,
                              0
                          )
                      )} change(s) written.`}
                {last.kind === 'rollback'
                    ? ` Rolled back to ${last.result.rolledBackTo.slice(0, 7)}.`
                    : ''}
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
    if (isConfigRepoProcedureMissing(error)) {
        return (
            <p className="text-muted-foreground text-sm">
                This read needs the config-repo procedures, which the API does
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
            <AlertTitle>Config repository backend is not mounted</AlertTitle>
            <AlertDescription>
                <p>
                    The page is wired to the procedures the project service
                    serves, but the BFF does not expose them yet. Nothing was
                    applied, and no repository state is invented.
                </p>
                <ul className="mt-2 space-y-0.5 font-mono text-xs">
                    {[
                        'configRepo.status',
                        'configRepo.plan',
                        'configRepo.drift',
                        'configRepo.history',
                        'configRepo.managed',
                        'configRepo.apply',
                        'configRepo.rollback',
                    ].map((procedure) => (
                        <li key={procedure}>{procedure}</li>
                    ))}
                </ul>
            </AlertDescription>
        </Alert>
    )
}
