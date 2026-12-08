'use client'

import { useParams } from 'next/navigation'

import type {
    StatusPageIncident,
    StatusPageOverall,
    StatusPageServiceState,
    StatusPageView,
} from '@deployer/bff-contracts'
import {
    EmptyState,
    InlineAlert,
    Panel,
    ReadError,
    Skeleton,
    StatusBadge,
    StatusMark,
    Time,
} from '@deployer/ui/dashboard'
import type { Tone } from '@deployer/ui/dashboard'

import {
    publicCertificateWarning,
    uptimePercentLabel,
} from '@/domains/status-page/model'
import { isNotFound, orpc } from '@/lib/orpc'
import { useQuery } from '@/lib/query'

import type { ReactNode } from 'react'

const OVERALL: Record<StatusPageOverall, { tone: Tone; word: string }> = {
    operational: { tone: 'live', word: 'Operational' },
    degraded: { tone: 'fault', word: 'Degraded' },
    major: { tone: 'fault', word: 'Major outage' },
    'not-checked': { tone: 'idle', word: 'Not checked' },
    'no-services': { tone: 'idle', word: 'No services' },
}

const SERVICE: Record<StatusPageServiceState, { tone: Tone; word: string }> = {
    operational: { tone: 'live', word: 'Operational' },
    degraded: { tone: 'fault', word: 'Degraded' },
    'not-checked': { tone: 'idle', word: 'Not checked' },
}

const SEVERITY: Record<
    StatusPageIncident['severity'],
    { tone: Tone; word: string }
> = {
    blocking: { tone: 'fault', word: 'Blocking' },
    action: { tone: 'idle', word: 'Needs action' },
}

function PublicShell({ children }: { children: ReactNode }) {
    return (
        <main className="mx-auto flex w-full max-w-3xl flex-col gap-6 px-4 py-10 sm:py-14">
            {children}
        </main>
    )
}

function NotFound() {
    return (
        <PublicShell>
            <div className="space-y-3">
                <p className="text-muted-foreground text-sm font-medium tracking-wide uppercase">
                    Service status
                </p>
                <h1 className="font-display text-3xl font-bold">
                    Status page not found
                </h1>
                <p className="text-muted-foreground max-w-prose">
                    This address is not published. Check the link you were
                    given, or ask the operator for the current one.
                </p>
            </div>
        </PublicShell>
    )
}

function StatusContent({ data }: { data: StatusPageView }) {
    const overall = OVERALL[data.overall]
    const incidents = [...data.incidents].sort((a, b) =>
        b.openedAt.localeCompare(a.openedAt)
    )

    return (
        <PublicShell>
            <header className="space-y-3">
                <p className="text-muted-foreground text-sm font-medium tracking-wide uppercase">
                    Service status
                </p>
                <h1 className="font-display text-3xl font-bold break-words sm:text-4xl">
                    {data.title}
                </h1>
                {data.message === '' ? null : (
                    <p className="text-muted-foreground max-w-prose">
                        {data.message}
                    </p>
                )}
                <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
                    <StatusBadge tone={overall.tone} word={overall.word} />
                    <span className="text-muted-foreground text-sm">
                        Updated{' '}
                        <Time value={data.generatedAt} mode="absolute" />
                    </span>
                </div>
            </header>

            {data.notChecked.includes('incidents') ? (
                <InlineAlert tone="warn" title="Incidents were not checked">
                    The incident ledger did not answer, so this page cannot say
                    whether anything is open. The components below still reflect
                    their stored state.
                </InlineAlert>
            ) : null}

            {data.notChecked.includes('checks') ? (
                <InlineAlert tone="warn" title="Synthetic checks were not read">
                    The checker did not answer, so the components below cannot
                    say whether their published routes are answering. This is
                    not an all-clear.
                </InlineAlert>
            ) : null}

            <Panel
                title="Components"
                meta={
                    data.services.length === 1
                        ? '1 service'
                        : `${String(data.services.length)} services`
                }
            >
                {data.services.length === 0 ? (
                    <EmptyState
                        title="No component is published"
                        hint="A status page lists the stored services of the company tree. A service that exists only as a browser draft is not shown."
                    />
                ) : (
                    <ul className="divide-border divide-y">
                        {data.services.map((service, index) => {
                            const state = SERVICE[service.state]
                            const certificate = publicCertificateWarning(
                                service.certificate
                            )
                            const measured =
                                service.uptime.day !== null ||
                                service.uptime.week !== null ||
                                service.uptime.month !== null
                            return (
                                <li
                                    key={`${service.name}-${String(index)}`}
                                    className="flex flex-col gap-2 px-4 py-3 sm:flex-row sm:items-start sm:justify-between sm:gap-6"
                                >
                                    <div className="min-w-0 space-y-1">
                                        <p className="font-medium break-words">
                                            {service.name}
                                        </p>
                                        {measured ? (
                                            <p className="text-muted-foreground text-sm">
                                                Uptime 24h{' '}
                                                {uptimePercentLabel(
                                                    service.uptime.day
                                                )}{' '}
                                                · 7d{' '}
                                                {uptimePercentLabel(
                                                    service.uptime.week
                                                )}{' '}
                                                · 30d{' '}
                                                {uptimePercentLabel(
                                                    service.uptime.month
                                                )}
                                            </p>
                                        ) : (
                                            <p className="text-muted-foreground text-sm">
                                                Uptime not measured yet.
                                            </p>
                                        )}
                                        {certificate === null ||
                                        service.certificate.expiresAt ===
                                            null ? null : (
                                            <p className="text-muted-foreground text-sm">
                                                {certificate === 'expired'
                                                    ? 'The TLS certificate expired on '
                                                    : 'The TLS certificate expires on '}
                                                <Time
                                                    value={
                                                        service.certificate
                                                            .expiresAt
                                                    }
                                                    mode="absolute"
                                                />
                                                .
                                            </p>
                                        )}
                                    </div>
                                    <div className="flex shrink-0 flex-wrap items-center gap-2">
                                        {certificate === null ? null : (
                                            <StatusMark
                                                tone="fault"
                                                word={
                                                    certificate === 'expired'
                                                        ? 'Certificate expired'
                                                        : 'Certificate expiring'
                                                }
                                            />
                                        )}
                                        <StatusMark
                                            tone={state.tone}
                                            word={state.word}
                                        />
                                    </div>
                                </li>
                            )
                        })}
                    </ul>
                )}
            </Panel>

            <Panel
                title="Open incidents"
                meta={
                    incidents.length === 0
                        ? undefined
                        : incidents.length === 1
                          ? '1 open'
                          : `${String(incidents.length)} open`
                }
            >
                {incidents.length === 0 ? (
                    <EmptyState
                        title="No open incident"
                        hint="The ledger has nothing open. An incident opens when a channel pages for a failed release, a silent node or an edge fault."
                    />
                ) : (
                    <ul className="divide-border divide-y">
                        {incidents.map((incident, index) => {
                            const severity = SEVERITY[incident.severity]
                            return (
                                <li
                                    key={`${incident.openedAt}-${String(index)}`}
                                    className="flex flex-col gap-2 px-4 py-3 sm:flex-row sm:items-start sm:justify-between sm:gap-6"
                                >
                                    <div className="min-w-0 space-y-1">
                                        <p className="font-medium break-words">
                                            {incident.title}
                                        </p>
                                        <p className="text-muted-foreground text-sm">
                                            Opened{' '}
                                            <Time value={incident.openedAt} />
                                        </p>
                                    </div>
                                    <StatusMark
                                        tone={severity.tone}
                                        word={severity.word}
                                    />
                                </li>
                            )
                        })}
                    </ul>
                )}
            </Panel>

            <footer className="text-muted-foreground flex flex-wrap items-center justify-between gap-2 text-xs">
                <span>
                    This page reports synthetic check state, uptime, certificate
                    warnings and open incidents. It does not show traffic or
                    request history.
                </span>
                <span>Powered by Deployer</span>
            </footer>
        </PublicShell>
    )
}

/**
 * The published status page.
 *
 * It lives OUTSIDE the `(app)` route group on purpose: that group mounts `AuthGate`, and this
 * page is the one screen a visitor must reach without a session. The BFF procedure is public
 * and returns only the fields a visitor may see.
 */
export default function PublicStatusPage() {
    const params = useParams<{ slug: string }>()
    const slug = decodeURIComponent(params.slug)
    const query = useQuery({
        ...orpc.statusPage.get.queryOptions({
            input: { params: { slug } },
        }),
        retry: false,
    })

    if (query.isError) {
        if (isNotFound(query.error)) return <NotFound />
        if (query.data === undefined) {
            return (
                <PublicShell>
                    <ReadError
                        what="this status page"
                        onRetry={() => {
                            void query.refetch()
                        }}
                    />
                </PublicShell>
            )
        }
    }

    if (query.isPending) {
        return (
            <PublicShell>
                <div className="space-y-3" aria-busy="true">
                    <Skeleton className="h-4 w-28" />
                    <Skeleton className="h-10 w-2/3" />
                    <Skeleton className="h-5 w-1/2" />
                </div>
                <Skeleton className="h-40 w-full" />
                <Skeleton className="h-32 w-full" />
            </PublicShell>
        )
    }

    return <StatusContent data={query.data} />
}
