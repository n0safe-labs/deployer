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
    platformSubsystems,
    platformVerdict,
    subsystemCounts,
    subsystemStateLabel,
    subsystemTone,
} from '@/domains/platform-metrics/platform-health.model'
import { AppLink } from '@/lib/app-link'

/**
 * The platform's default operational verdict.
 *
 * The BFF already composes every service's readiness, the ingress lanes, the
 * engine and the artifact list into one answer. This screen renders that answer
 * as the operator's first stop: the verdict, then one state per subsystem, with
 * the evidence that produced it. It does not fan out to the services again.
 */
export default function PlatformHealthPage() {
    const query = usePlatformHealth()
    const refresh = () => {
        void query.refetch()
    }
    const data = query.data
    const verdict = data === undefined ? null : platformVerdict(data)
    const subsystems = data === undefined ? [] : platformSubsystems(data)
    const counts = subsystemCounts(subsystems)

    return (
        <PageFrame>
            <PageHeader
                title="Platform health"
                description="The edge's own roll-up of every service, the ingress lanes, the container engine and the release artifacts. The verdict is the platform's answer, not this screen's opinion."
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
                            <dl className="grid grid-cols-2 gap-x-6 gap-y-1 text-sm sm:grid-cols-4">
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
                                <div>
                                    <dt className="text-muted-foreground">
                                        Unknown
                                    </dt>
                                    <dd className="font-medium tabular-nums">
                                        {counts.unknown}
                                    </dd>
                                </div>
                            </dl>
                        </div>
                    </Panel>

                    <Panel
                        title="Subsystems"
                        meta={`${String(subsystems.length)} reported`}
                        description="Every row comes from the roll-up. A subsystem the answer did not report is Unknown, never a silent healthy."
                    >
                        {subsystems.length === 0 ? (
                            <EmptyState
                                icon={ShieldCheck}
                                title="The roll-up reported no subsystems"
                                hint="That is not a clean bill of health: the edge answered without any service, ingress or engine evidence."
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
                                            </div>
                                            <p className="text-muted-foreground text-sm">
                                                {subsystem.detail}
                                            </p>
                                        </div>
                                        {subsystem.href.startsWith('/') ? (
                                            <Button
                                                asChild
                                                size="sm"
                                                variant="quiet"
                                            >
                                                <AppLink href={subsystem.href}>
                                                    Open
                                                </AppLink>
                                            </Button>
                                        ) : (
                                            <Button
                                                asChild
                                                size="sm"
                                                variant="quiet"
                                            >
                                                <a
                                                    href={subsystem.href}
                                                    target="_blank"
                                                    rel="noreferrer"
                                                >
                                                    Probe
                                                </a>
                                            </Button>
                                        )}
                                    </li>
                                ))}
                            </ul>
                        )}
                    </Panel>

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
