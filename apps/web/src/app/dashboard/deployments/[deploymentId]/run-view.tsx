'use client'

import { ExternalLink } from 'lucide-react'
import { useMemo, type ReactNode } from 'react'

import type { Deployment, DeploymentStatus } from '@deployer/contracts-entities'

import { EmptyState } from '@/components/dashboard/EmptyState'
import { EnvironmentBadge } from '@/components/dashboard/env-badge'
import { PageFrame } from '@/components/dashboard/PageFrame'
import { PaneGrid } from '@/components/dashboard/panes'
import { PageError } from '@/components/dashboard/PageStates'
import { Status } from '@/components/dashboard/status/Status'
import { Timeline } from '@/components/dashboard/timeline'
import { useNow } from '@/components/dashboard/use-now'
import {
    isDeploymentId,
    useDeployment,
    useDeploymentRollbackHistory,
    useDeploymentStream,
    useServiceEnvironmentSuccesses,
} from '@/domains/deployment/hooks'
import { useService } from '@/domains/service/hooks'
import { formatAbsolute, formatDuration } from '@/lib/format/time'
import { getErrorMessage } from '@/lib/orpc/typed-errors'
import { usePaneQuery } from '@/lib/query/panes'
import {
    AuthDashboardDeployments,
    AuthDashboardProjectsProjectIdServicesServiceId,
} from '@/routes'
import { useParams, useSearchParams } from '@/routes/hooks'

import { IdChip } from '../../projects/_components/workload/CopyButton'
import { resolveRollbackTarget } from '../../projects/_utils/rollback'
import {
    deploymentDurationMs,
    deploymentStartedAt,
    isInProgress,
} from '../../projects/_utils/workload'
import { commitUrl, compareRuns } from '../_utils/deployment-run'

import { RunActions } from './_components/run-actions'
import { RunConsole } from './_components/run-console'
import { RunPane } from './_components/run-pane'
import { RunVerification } from './_components/run-verification'
import { liveStatus, runTimeline, shortRunId } from './_utils/run'
import { AuthDashboardDeploymentsDeploymentId as RunRoute } from '@/routes'

function Section({
    id,
    title,
    aside,
    children,
}: {
    id: string
    title: string
    aside?: ReactNode
    children: ReactNode
}) {
    return (
        <section
            aria-labelledby={id}
            className="border-border/60 space-y-3 border-t pt-4"
        >
            <div className="flex flex-wrap items-baseline justify-between gap-2">
                <h2 id={id} className="text-sm font-medium">
                    {title}
                </h2>
                {aside}
            </div>
            {children}
        </section>
    )
}

function Fact({ label, children }: { label: string; children: ReactNode }) {
    return (
        <div className="min-w-0">
            <dt className="text-muted-foreground text-xs">{label}</dt>
            <dd className="mt-0.5 text-sm break-words">{children}</dd>
        </div>
    )
}

function Missing({ label }: { label: string }) {
    return <span className="text-muted-foreground">{label}</span>
}

function Source({ run }: { run: Deployment }) {
    const link = commitUrl(run.sourceConfig)
    const branch = run.sourceConfig?.branch ?? null
    const sha = run.sourceConfig?.commitSha ?? null

    return (
        <span className="inline-flex flex-wrap items-baseline gap-x-2 gap-y-1">
            <span>{run.sourceType}</span>
            {branch === null ? null : (
                <code className="font-mono text-xs">{branch}</code>
            )}
            {sha === null ? null : link === null ? (
                <code className="font-mono text-xs" title={sha}>
                    {sha.slice(0, 8)}
                </code>
            ) : (
                <a
                    href={link}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="text-foreground inline-flex items-center gap-1 font-mono text-xs underline underline-offset-4"
                >
                    {sha.slice(0, 8)}
                    <ExternalLink className="size-4" aria-hidden />
                    <span className="sr-only">
                        commit {sha} (opens in a new tab)
                    </span>
                </a>
            )}
        </span>
    )
}

/** The ledger filters this run was opened from, carried back by "Back to runs". */
function carried(search: {
    project?: string
    service?: string
    environment?: string
    env?: string
    status?: string
    q?: string
    sort?: string
}): Record<string, string | undefined> {
    return {
        project: search.project,
        service: search.service,
        environment: search.environment,
        env: search.env,
        status: search.status,
        q: search.q,
        sort: search.sort,
    }
}

export function RunSkeleton() {
    return (
        <PageFrame
            template="detail"
            eyebrow="Workloads"
            title="Run"
            shape="detail"
            rows={3}
        />
    )
}

/**
 * One run sheet: the stream-fed verdict, what the run recorded, the phases it
 * actually reached, its serving evidence (and what this console cannot see), the
 * previous success, past restores, and the output.
 *
 * The status is one derivation — `deployment.stream` over the loaded row — so
 * the header, the timeline's outcome and the console's "final" agree.
 */
export function RunView() {
    const params = useParams(RunRoute)
    const deploymentId = params.deploymentId
    const runQuery = useDeployment(deploymentId)
    const run = runQuery.data ?? null

    const serviceQuery = useService(run?.serviceId ?? '')
    const successes = useServiceEnvironmentSuccesses(
        run?.serviceId,
        run?.environment
    )
    const history = useDeploymentRollbackHistory(run?.id ?? '')
    const stream = useDeploymentStream(deploymentId)
    const now = useNow()

    const status = useMemo<DeploymentStatus>(
        () =>
            run === null
                ? 'pending'
                : liveStatus(stream.data ?? [], run.status),
        [run, stream.data]
    )

    const siblings = useMemo(
        () => (run === null ? [] : [run, ...(successes.data?.data ?? [])]),
        [run, successes.data]
    )
    const previous = useMemo(
        () => (run === null ? null : resolveRollbackTarget(siblings, run.id)),
        [siblings, run]
    )
    const { pane, compare, setCompare, setPane } = usePaneQuery()
    const compared =
        compare === null
            ? previous
            : (siblings.find(
                  (candidate) =>
                      candidate.id === compare && candidate.status === 'success'
              ) ?? previous)
    const paneRunId =
        pane !== null && pane.kind === 'deployment' && pane.id !== run?.id
            ? pane.id
            : null

    const routeSearch = useSearchParams(RunRoute)
    const backSearch = carried(routeSearch)

    if (!isDeploymentId(deploymentId)) {
        return (
            <RunMissing deploymentId={deploymentId} backSearch={backSearch} />
        )
    }

    if (runQuery.isError) {
        return (
            <PageFrame template="detail" eyebrow="Workloads" title="Run">
                <PageError
                    autoFocusRetry
                    title="This run could not be loaded"
                    message="Nothing on this page was changed. Retry reads the same run again."
                    details={getErrorMessage(runQuery.error)}
                    onRetry={() => void runQuery.refetch()}
                />
            </PageFrame>
        )
    }

    if (run === null) {
        return runQuery.isPending ? (
            <RunSkeleton />
        ) : (
            <RunMissing deploymentId={deploymentId} backSearch={backSearch} />
        )
    }

    const service = serviceQuery.data ?? null
    const started = deploymentStartedAt(run)
    const duration = formatDuration(deploymentDurationMs(run, status, now))
    const running = isInProgress(status)
    const restores = history.data?.rollbacks ?? []

    return (
        <PageFrame
            template="detail"
            eyebrow="Workloads"
            title={`Run ${shortRunId(run.id)}`}
            chips={[
                <Status key="status" model="deployment" value={status} />,
                <EnvironmentBadge key="env" environment={run.environment} />,
            ]}
            description={`Started ${formatAbsolute(started)} · ${running ? `${duration} and counting` : `took ${duration}`}`}
            actions={
                <RunActions
                    run={run}
                    status={status}
                    now={now}
                    rollbackTarget={previous}
                    backSearch={backSearch}
                />
            }
        >
            <PaneGrid
                secondary={
                    paneRunId === null ? null : (
                        <RunPane
                            id={paneRunId}
                            onClose={() => {
                                setPane(null)
                            }}
                        />
                    )
                }
            >
                <div className="space-y-6">
                    <dl className="grid gap-x-6 gap-y-4 sm:grid-cols-2 lg:grid-cols-4">
                        <Fact label="Service">
                            {service === null ? (
                                <Missing label="name unavailable" />
                            ) : (
                                <AuthDashboardProjectsProjectIdServicesServiceId.Link
                                    projectId={service.projectId}
                                    serviceId={run.serviceId}
                                    className="underline underline-offset-4"
                                >
                                    {service.name}
                                </AuthDashboardProjectsProjectIdServicesServiceId.Link>
                            )}
                        </Fact>
                        <Fact label="Actor">
                            {run.triggeredBy ?? (
                                <Missing label="not recorded" />
                            )}
                        </Fact>
                        <Fact label="Source">
                            <Source run={run} />
                        </Fact>
                        <Fact label="Image">
                            {run.containerImage === null ? (
                                <Missing label="not recorded" />
                            ) : (
                                <code className="font-mono text-xs">
                                    {run.containerImage}
                                </code>
                            )}
                        </Fact>
                        <Fact label="Run id">
                            <IdChip id={run.id} label="Copy run id" />
                        </Fact>
                        <Fact label="Container">
                            {run.containerName === null ? (
                                <Missing label="not recorded" />
                            ) : (
                                <code className="font-mono text-xs">
                                    {run.containerName}
                                </code>
                            )}
                        </Fact>
                    </dl>

                    <Section id="run-timeline" title="Recorded phases">
                        <Timeline
                            entries={runTimeline(run)}
                            label="Phases this run recorded"
                        />
                    </Section>

                    <Section id="run-evidence" title="Serving evidence">
                        <RunVerification run={run} status={status} />
                    </Section>

                    <Section
                        id="run-compare"
                        title="Compare with a success"
                        aside={
                            (successes.data?.data.length ?? 0) > 1 &&
                            compared !== null ? (
                                <span className="flex flex-wrap items-center gap-3">
                                    <label
                                        className="text-muted-foreground flex items-center gap-2 text-xs"
                                        htmlFor="run-compare-with"
                                    >
                                        Compare with
                                        <select
                                            id="run-compare-with"
                                            value={compared.id}
                                            onChange={(event) => {
                                                setCompare(event.target.value)
                                            }}
                                            className="border-border bg-background text-foreground rounded-md border px-2 py-1 text-xs"
                                        >
                                            {(successes.data?.data ?? []).map(
                                                (row) => (
                                                    <option
                                                        key={row.id}
                                                        value={row.id}
                                                    >
                                                        {`${shortRunId(row.id)} · ${formatAbsolute(row.createdAt)}`}
                                                    </option>
                                                )
                                            )}
                                        </select>
                                    </label>
                                    {paneRunId === compared.id ? (
                                        <span className="text-muted-foreground text-xs">
                                            Shown in the second pane
                                        </span>
                                    ) : (
                                        <button
                                            type="button"
                                            onClick={() => {
                                                setPane({
                                                    kind: 'deployment',
                                                    id: compared.id,
                                                })
                                            }}
                                            className="focus-visible:ring-ring text-xs underline underline-offset-4 focus-visible:ring-2 focus-visible:outline-none"
                                        >
                                            Open in a pane
                                        </button>
                                    )}
                                </span>
                            ) : undefined
                        }
                    >
                        {compared === null ? (
                            <p className="text-muted-foreground text-sm">
                                {successes.isPending
                                    ? 'Looking for an earlier success of this service in this environment…'
                                    : successes.isError
                                      ? 'The earlier successes could not be loaded, so there is nothing to compare this run with.'
                                      : `No successful run of this service in ${run.environment} is older than this one.`}
                            </p>
                        ) : (
                            <div className="overflow-x-auto">
                                <table className="w-full text-sm">
                                    <caption className="text-muted-foreground mb-2 text-left text-xs">
                                        This run against{' '}
                                        <code className="font-mono">
                                            {shortRunId(compared.id)}
                                        </code>
                                        .
                                    </caption>
                                    <thead>
                                        <tr className="text-muted-foreground text-left text-xs">
                                            <th
                                                scope="col"
                                                className="py-1 pr-3 font-normal"
                                            >
                                                Field
                                            </th>
                                            <th
                                                scope="col"
                                                className="py-1 pr-3 font-normal"
                                            >
                                                This run
                                            </th>
                                            <th
                                                scope="col"
                                                className="py-1 font-normal"
                                            >
                                                Compared run
                                            </th>
                                        </tr>
                                    </thead>
                                    <tbody>
                                        {compareRuns(run, compared, now).map(
                                            (row) => (
                                                <tr
                                                    key={row.label}
                                                    className="border-border/60 border-t"
                                                >
                                                    <th
                                                        scope="row"
                                                        className="text-muted-foreground py-1 pr-3 text-left font-normal"
                                                    >
                                                        {row.label}
                                                    </th>
                                                    <td className="py-1 pr-3 font-mono text-xs">
                                                        {row.current}
                                                        {row.changed ? (
                                                            <span className="sr-only">
                                                                {' '}
                                                                (changed)
                                                            </span>
                                                        ) : null}
                                                    </td>
                                                    <td className="py-1 font-mono text-xs">
                                                        {row.previous}
                                                    </td>
                                                </tr>
                                            )
                                        )}
                                    </tbody>
                                </table>
                            </div>
                        )}
                    </Section>

                    <Section id="run-rollbacks" title="Past restores">
                        {history.isError ? (
                            <PageError
                                register="blocked"
                                title="The restore history could not be loaded"
                                details={getErrorMessage(history.error)}
                                onRetry={() => void history.refetch()}
                            />
                        ) : history.isPending ? (
                            <p className="text-muted-foreground text-sm">
                                Reading the restore history…
                            </p>
                        ) : restores.length === 0 ? (
                            <EmptyState
                                compact
                                title="No restore recorded for this run"
                                reason="No rollback has replaced this run, and this run has not restored an earlier one."
                            />
                        ) : (
                            <ul className="space-y-2">
                                {restores.map((rollback) => (
                                    <li
                                        key={rollback.id}
                                        className="border-border/60 flex flex-wrap items-baseline gap-x-3 gap-y-1 border-b py-2 last:border-b-0"
                                    >
                                        <Status
                                            model="rollback"
                                            value={rollback.status}
                                            size="sm"
                                        />
                                        <span className="text-sm">
                                            Restored{' '}
                                            <code className="font-mono text-xs">
                                                {shortRunId(
                                                    rollback.toDeploymentId
                                                )}
                                            </code>{' '}
                                            over{' '}
                                            <code className="font-mono text-xs">
                                                {shortRunId(
                                                    rollback.fromDeploymentId
                                                )}
                                            </code>
                                        </span>
                                        <time
                                            dateTime={
                                                rollback.startedAt ??
                                                rollback.createdAt
                                            }
                                            className="text-muted-foreground text-xs tabular-nums"
                                        >
                                            {formatAbsolute(
                                                rollback.startedAt ??
                                                    rollback.createdAt
                                            )}
                                        </time>
                                        {rollback.reason === null ? null : (
                                            <span className="text-muted-foreground text-sm">
                                                {rollback.reason}
                                            </span>
                                        )}
                                    </li>
                                ))}
                            </ul>
                        )}
                    </Section>

                    <Section id="run-output" title="Output">
                        <RunConsole deploymentId={run.id} status={status} />
                    </Section>
                </div>
            </PaneGrid>
        </PageFrame>
    )
}

function RunMissing({
    deploymentId,
    backSearch,
}: {
    deploymentId: string
    backSearch: Record<string, string | undefined>
}) {
    return (
        <PageFrame template="detail" eyebrow="Workloads" title="Run">
            <EmptyState
                title="Run not found"
                reason={`No run with the id ${deploymentId} is available to you. It may belong to another project, or the address is wrong.`}
                action={{
                    label: 'Back to runs',
                    href: AuthDashboardDeployments({}, backSearch),
                }}
            />
        </PageFrame>
    )
}
