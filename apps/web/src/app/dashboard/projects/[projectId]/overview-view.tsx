'use client'

import { ArrowUpRight } from 'lucide-react'
import Link from 'next/link'
import { useMemo } from 'react'

import type { Deployment, SourceType } from '@deployer/contracts-entities'

import { EmptyState } from '@/components/dashboard/EmptyState'
import { EnvironmentBadge } from '@/components/dashboard/env-badge'
import { PageError } from '@/components/dashboard/PageStates'
import { Time } from '@/components/dashboard/relative-time'
import { ContentReserve } from '@/components/dashboard/Skeletons'
import { Status } from '@/components/dashboard/status/Status'
import { useDeploymentList } from '@/domains/deployment/hooks'
import { useServiceList } from '@/domains/service/hooks'
import { formatDurationMs } from '@/lib/format/duration'
import {
    AuthDashboardDeployments,
    AuthDashboardProjectsProjectId,
    AuthDashboardProjectsProjectIdServicesServiceId,
    AuthDashboardServices,
} from '@/routes'
import { useParams } from '@/routes/hooks'

import type { ReactNode } from 'react'

/** Top-level services listed here. The block says so when the project has more. */
const SERVICES_LIMIT = 50
/** Run window used for the last-run lamps and the failing set. */
const RUNS_LIMIT = 100
/** Run rows the "Latest runs" block prints. */
const RUNS_SHOWN = 8

const SOURCE_LABEL = {
    github: 'GitHub',
    gitlab: 'GitLab',
    git: 'Git',
    upload: 'Upload',
    custom: 'Custom',
} satisfies Record<SourceType, string>

/**
 * Project overview — three readings, no KPI strip.
 *
 * Every number comes from a server count or from a named window, and the window
 * is stated whenever it bounds a fact: the service total is `meta.total`, the
 * newest run per service comes from the newest `RUNS_LIMIT` runs, and when that
 * window cannot cover every service the failing line says so instead of
 * reporting a fleet fact it does not hold (`D1`).
 *
 * No `StatStrip`: a strip of window properties above a list is the KPI pattern
 * the console bans, and the shell's fact line already carries identity and scale.
 */
export function DashboardProjectOverviewView() {
    const { projectId } = useParams(AuthDashboardProjectsProjectId)

    const servicesQuery = useServiceList({
        query: {
            filter: {
                projectId: { operator: 'eq', value: projectId },
                parentId: { operator: 'isNull', value: true },
            },
            limit: SERVICES_LIMIT,
            offset: 0,
            sortBy: 'name',
            sortDirection: 'asc',
        },
    })
    const runsQuery = useDeploymentList({
        query: {
            filter: { projectId: { operator: 'eq', value: projectId } },
            limit: RUNS_LIMIT,
            offset: 0,
            sortBy: 'createdAt',
            sortDirection: 'desc',
        },
    })

    const services = servicesQuery.data?.data ?? []
    const servicesTotal = servicesQuery.data?.meta.total ?? services.length
    const serviceNames = useMemo(
        () => new Map(services.map((service) => [service.id, service.name])),
        [services]
    )

    // Newest run per service. Sorted here rather than trusting the response
    // order, so "newest" is provable from this file.
    const runs = useMemo(
        () =>
            [...(runsQuery.data?.data ?? [])].sort(
                (a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt)
            ),
        [runsQuery.data]
    )
    const runsTotal = runsQuery.data?.meta.total ?? runs.length
    const latestByService = useMemo(() => {
        const map = new Map<string, Deployment>()
        for (const run of runs) {
            if (!map.has(run.serviceId)) map.set(run.serviceId, run)
        }
        return map
    }, [runs])

    const failing = services.filter(
        (service) => latestByService.get(service.id)?.status === 'failed'
    )
    const servicesWithoutRun = services.filter(
        (service) => !latestByService.has(service.id)
    ).length
    const attentionIsExact =
        servicesTotal <= SERVICES_LIMIT &&
        (runsTotal <= RUNS_LIMIT || servicesWithoutRun === 0)

    const openServicesHref = AuthDashboardServices(undefined, {
        project: projectId,
    })

    return (
        <div className="space-y-6">
            <Section
                title="Services"
                summary={
                    servicesQuery.isSuccess
                        ? `${String(servicesTotal)} ${
                              servicesTotal === 1 ? 'service' : 'services'
                          }${
                              servicesTotal > SERVICES_LIMIT
                                  ? ` · showing the first ${String(SERVICES_LIMIT)}`
                                  : ''
                          }`
                        : null
                }
                action={{ label: 'Open services', href: openServicesHref }}
            >
                {servicesQuery.isError ? (
                    <PageError
                        register="blocked"
                        title="Could not load the project's services"
                        onRetry={() => {
                            void servicesQuery.refetch()
                        }}
                    />
                ) : servicesQuery.isLoading ? (
                    <ContentReserve
                        shape="lines"
                        count={5}
                        label="Loading services…"
                    />
                ) : services.length === 0 ? (
                    <EmptyState
                        title="No services yet"
                        reason="A service is what you deploy; this project has none."
                        action={{
                            label: 'Open services',
                            href: openServicesHref,
                        }}
                    />
                ) : (
                    <ul className="divide-border/60 divide-y">
                        {services.map((service) => {
                            const run = latestByService.get(service.id)
                            return (
                                <li key={service.id}>
                                    <AuthDashboardProjectsProjectIdServicesServiceId.Link
                                        projectId={projectId}
                                        serviceId={service.id}
                                        className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2"
                                    >
                                        {run === undefined ? (
                                            <span
                                                aria-hidden
                                                className="bg-status-idle size-2 shrink-0 rounded-full"
                                            />
                                        ) : (
                                            <Status
                                                model="deployment"
                                                value={run.status}
                                                form="dot"
                                            />
                                        )}
                                        <span className="truncate text-sm font-medium">
                                            {service.name}
                                        </span>
                                        {service.isActive ? null : (
                                            <span className="text-muted-foreground text-xs">
                                                switched off
                                            </span>
                                        )}
                                        <span className="text-muted-foreground ml-auto shrink-0 text-xs">
                                            {run === undefined ? (
                                                'no run yet'
                                            ) : (
                                                <Time iso={run.createdAt} />
                                            )}
                                        </span>
                                    </AuthDashboardProjectsProjectIdServicesServiceId.Link>
                                </li>
                            )
                        })}
                    </ul>
                )}
            </Section>

            {(attentionIsExact || failing.length > 0) && services.length > 0 ? (
                <Section
                    title="Failing services"
                    summary={
                        attentionIsExact
                            ? `${String(failing.length)} of ${String(
                                  servicesTotal
                              )} ${
                                  servicesTotal === 1 ? 'service' : 'services'
                              } failing`
                            : `${String(failing.length)} failing among the newest ${String(
                                  RUNS_LIMIT
                              )} runs`
                    }
                >
                    {failing.length === 0 ? (
                        <p className="text-muted-foreground py-2 text-sm">
                            Every service&apos;s newest run succeeded.
                        </p>
                    ) : (
                        <ul className="divide-border/60 divide-y">
                            {failing.map((service) => {
                                const run = latestByService.get(service.id)
                                if (run === undefined) return null
                                return (
                                    <li
                                        key={service.id}
                                        className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2"
                                    >
                                        <Status
                                            model="deployment"
                                            value={run.status}
                                            size="sm"
                                        />
                                        <AuthDashboardProjectsProjectIdServicesServiceId.Link
                                            projectId={projectId}
                                            serviceId={service.id}
                                            className="truncate text-sm font-medium hover:underline"
                                        >
                                            {service.name}
                                        </AuthDashboardProjectsProjectIdServicesServiceId.Link>
                                        <EnvironmentBadge
                                            environment={run.environment}
                                        />
                                        <Time
                                            iso={run.createdAt}
                                            className="text-muted-foreground ml-auto shrink-0 text-xs"
                                        />
                                    </li>
                                )
                            })}
                        </ul>
                    )}
                </Section>
            ) : null}

            <Section
                title="Latest runs"
                summary={
                    runsQuery.isSuccess
                        ? `${String(runsTotal)} in total${
                              runsTotal > RUNS_LIMIT
                                  ? ` · newest ${String(RUNS_LIMIT)} shown`
                                  : ''
                          }`
                        : null
                }
                action={{
                    label: 'All deployments',
                    href: AuthDashboardDeployments(undefined, {
                        project: projectId,
                    }),
                }}
            >
                {runsQuery.isError ? (
                    <PageError
                        register="blocked"
                        title="Could not load this project's runs"
                        onRetry={() => {
                            void runsQuery.refetch()
                        }}
                    />
                ) : runsQuery.isLoading ? (
                    <ContentReserve
                        shape="lines"
                        count={RUNS_SHOWN}
                        label="Loading runs…"
                    />
                ) : runs.length === 0 ? (
                    <EmptyState
                        title="No runs yet"
                        reason="Open a service and choose Deploy; its runs appear here."
                        action={{
                            label: 'Open services',
                            href: openServicesHref,
                        }}
                    />
                ) : (
                    <ul className="divide-border/60 divide-y">
                        {runs.slice(0, RUNS_SHOWN).map((run) => (
                            <li key={run.id}>
                                {/* One destination per row: the run. The run's own
                                    route exists (`/deployments/[deploymentId]`) but the
                                    generated routes barrel does not export it yet, so
                                    this is the ledger's live run parameter — swap the
                                    `search` here once `dr:build` publishes the route. */}
                                <AuthDashboardDeployments.Link
                                    search={{ deploymentId: run.id }}
                                    className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2"
                                >
                                    <Status
                                        model="deployment"
                                        value={run.status}
                                        size="sm"
                                    />
                                    <span className="truncate text-sm font-medium">
                                        {serviceNames.get(run.serviceId) ??
                                            'Service'}
                                    </span>
                                    <EnvironmentBadge
                                        environment={run.environment}
                                    />
                                    <span className="text-muted-foreground text-xs">
                                        {SOURCE_LABEL[run.sourceType]}
                                    </span>
                                    <span className="text-muted-foreground text-xs tabular-nums">
                                        {runDuration(run)}
                                    </span>
                                    <Time
                                        iso={run.createdAt}
                                        className="text-muted-foreground ml-auto shrink-0 text-xs"
                                    />
                                </AuthDashboardDeployments.Link>
                            </li>
                        ))}
                    </ul>
                )}
            </Section>
        </div>
    )
}

/**
 * A run's wall-clock duration: creation to the last recorded stage end. A run
 * that has not reached a terminal stage prints `—` rather than a number that
 * keeps growing.
 */
function runDuration(run: Deployment): string {
    const end = run.deployCompletedAt ?? run.buildCompletedAt
    if (end === null) return '—'
    const start = Date.parse(run.createdAt)
    const finish = Date.parse(end)
    if (!Number.isFinite(start) || !Number.isFinite(finish)) return '—'
    return formatDurationMs(finish - start)
}

/**
 * One reading: a heading, its count/scope line, and one link to the surface that
 * owns the full set. Sections are hairline-separated blocks, not cards.
 */
function Section({
    title,
    summary,
    action,
    children,
}: {
    title: string
    summary?: ReactNode
    action?: { label: string; href: string }
    children: ReactNode
}) {
    return (
        <section className="space-y-1">
            <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
                <div className="flex flex-wrap items-baseline gap-x-2">
                    <h2 className="text-sm font-medium">{title}</h2>
                    {summary === null || summary === undefined ? null : (
                        <p className="text-muted-foreground text-xs">
                            {summary}
                        </p>
                    )}
                </div>
                {action ? (
                    <Link
                        href={action.href}
                        className="text-muted-foreground hover:text-foreground inline-flex items-center gap-1 text-xs"
                    >
                        {action.label}
                        <ArrowUpRight className="size-4" aria-hidden />
                    </Link>
                ) : null}
            </div>
            {children}
        </section>
    )
}
