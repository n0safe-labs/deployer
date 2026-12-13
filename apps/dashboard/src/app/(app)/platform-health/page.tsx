'use client'

import { RefreshCw, ShieldCheck } from 'lucide-react'

import {
    Button,
    EmptyState,
    PageFrame,
    PageHeader,
    Panel,
    ReadError,
    Skeleton,
    StatusMark,
    Time,
} from '@deployer/ui/dashboard'

import { usePlatformHealth } from '@/domains/platform-metrics/hooks'
import {
    platformOmissions,
    platformSubsystems,
    platformVerdict,
    subsystemCounts,
    subsystemStateLabel,
    subsystemTone,
} from '@/domains/platform-metrics/models/platform-health.model'
import { AppLink } from '@/lib/nav/app-link'

/**
 * The platform's default operational verdict.
 *
 * The BFF composes every required service's readiness and the ingress lanes into
 * one answer; the engine and the artifact list are optional evidence. This
 * screen renders that answer as the operator's first stop: the verdict, then one
 * state per reported subsystem, with the sources the endpoint did not compose
 * named below. It does not fan out to the services again.
 */
export default function PlatformHealthPage() {
    const query = usePlatformHealth()
    const refresh = () => {
        void query.refetch()
    }
    const data = query.data
    const verdict = data === undefined ? null : platformVerdict(data)
    const subsystems = data === undefined ? [] : platformSubsystems(data)
    const omissions = data === undefined ? [] : platformOmissions(data)
    const counts = subsystemCounts(subsystems)

    return (
        <PageFrame>
            <PageHeader
                title="Platform health"
                description="The edge's own roll-up of every required service and the ingress lanes. The verdict is the platform's answer; sources this endpoint does not compose are named below."
                meta={
                    data === undefined ? null : (
                        <>
                            {data.mode === 'production'
                                ? 'Production'
                                : 'Local'}{' '}
                            · generated <Time value={data.generatedAt} />
                            {data.convergedAt === null ? null : (
                                <>
                                    {' '}
                                    · converged{' '}
                                    <Time value={data.convergedAt} />
                                </>
                            )}
                        </>
                    )
                }
                actions={
                    <Button
                        variant="secondary"
                        onClick={refresh}
                        loading={query.isFetching}
                    >
                        <RefreshCw aria-hidden />
                        Refresh
                    </Button>
                }
            />

            {query.isError ? (
                <ReadError what="the platform roll-up" onRetry={refresh} />
            ) : data === undefined || verdict === null ? (
                <div
                    role="status"
                    aria-busy="true"
                    className="flex flex-col gap-4"
                >
                    <span className="sr-only">
                        Loading the platform roll-up
                    </span>
                    <Skeleton className="h-32 w-full" />
                    <Skeleton className="h-64 w-full" />
                </div>
            ) : (
                <>
                    <Panel padded>
                        <div className="flex flex-wrap items-start justify-between gap-4">
                            <div className="flex items-start gap-3">
                                <ShieldCheck
                                    aria-hidden
                                    className="text-muted-foreground mt-0.5 size-5"
                                />
                                <div className="space-y-1">
                                    <div className="flex flex-wrap items-center gap-2">
                                        <StatusMark
                                            tone={verdict.tone}
                                            word={verdict.word}
                                        />
                                        <span className="font-semibold">
                                            {verdict.word === 'Healthy'
                                                ? 'This deployment is healthy'
                                                : verdict.word === 'Degraded'
                                                  ? 'This deployment is degraded'
                                                  : 'This deployment is unreachable'}
                                        </span>
                                    </div>
                                    <p className="text-muted-foreground max-w-2xl text-sm">
                                        {verdict.description}
                                    </p>
                                </div>
                            </div>
                            <dl className="grid grid-cols-2 gap-x-6 gap-y-1 text-sm sm:grid-cols-3">
                                <div>
                                    <dt className="text-muted-foreground">
                                        Healthy
                                    </dt>
                                    <dd className="font-medium tabular-nums">
                                        {counts.healthy}
                                    </dd>
                                </div>
                                <div>
                                    <dt className="text-muted-foreground">
                                        Degraded
                                    </dt>
                                    <dd className="font-medium tabular-nums">
                                        {counts.degraded}
                                    </dd>
                                </div>
                                <div>
                                    <dt className="text-muted-foreground">
                                        Unreachable
                                    </dt>
                                    <dd className="font-medium tabular-nums">
                                        {counts.unreachable}
                                    </dd>
                                </div>
                            </dl>
                        </div>
                    </Panel>

                    <Panel
                        title="Subsystems"
                        meta={`${String(subsystems.filter((row) => row.partOfVerdict).length)} in the verdict`}
                        description="Only required services are in the verdict. Optional services are listed but excluded, and sources this endpoint does not compose are named below, never counted as healthy."
                    >
                        {subsystems.length === 0 ? (
                            <EmptyState
                                icon={ShieldCheck}
                                title="The roll-up reported no subsystems"
                                hint="That is not a clean bill of health: the edge answered without any service or ingress evidence. Missing sources are named below rather than rendered as healthy."
                            />
                        ) : (
                            <ul className="divide-border divide-y px-4">
                                {subsystems.map((subsystem) => (
                                    <li
                                        key={subsystem.key}
                                        className="flex flex-wrap items-start justify-between gap-3 py-3"
                                    >
                                        <div className="min-w-0 space-y-1">
                                            <div className="flex flex-wrap items-center gap-2">
                                                <StatusMark
                                                    tone={subsystemTone(
                                                        subsystem.state
                                                    )}
                                                    word={subsystemStateLabel(
                                                        subsystem.state
                                                    )}
                                                />
                                                <span className="font-medium">
                                                    {subsystem.label}
                                                </span>
                                                {subsystem.note ===
                                                null ? null : (
                                                    <span className="text-muted-foreground text-xs">
                                                        {subsystem.note}
                                                    </span>
                                                )}
                                            </div>
                                            <p className="text-muted-foreground text-sm">
                                                {subsystem.detail}
                                            </p>
                                        </div>
                                        {subsystem.href !== null ? (
                                            <Button
                                                asChild
                                                size="sm"
                                                variant="quiet"
                                            >
                                                <AppLink
                                                    href={subsystem.href}
                                                    aria-label={`Open ${subsystem.label}`}
                                                >
                                                    Open
                                                </AppLink>
                                            </Button>
                                        ) : subsystem.address !== null ? (
                                            <code className="text-muted-foreground text-xs break-all">
                                                <span className="sr-only">
                                                    Internal address{' '}
                                                </span>
                                                {subsystem.address}
                                            </code>
                                        ) : null}
                                    </li>
                                ))}
                            </ul>
                        )}
                    </Panel>

                    {omissions.length === 0 ? null : (
                        <section className="text-muted-foreground space-y-1 text-sm">
                            <h2 className="text-foreground text-sm font-medium">
                                Not part of this roll-up
                            </h2>
                            {omissions.map((omission) => (
                                <p key={omission.key}>
                                    <span className="font-medium">
                                        {omission.label}
                                    </span>{' '}
                                    — {omission.detail}
                                </p>
                            ))}
                        </section>
                    )}

                    <p className="text-muted-foreground text-sm">
                        This is also the public{' '}
                        <span className="font-mono">/health/platform</span>{' '}
                        answer the CLI reads. It requires no session: a
                        readiness probe that answers 401 fails exactly when it
                        is needed.
                    </p>
                </>
            )}
        </PageFrame>
    )
}
