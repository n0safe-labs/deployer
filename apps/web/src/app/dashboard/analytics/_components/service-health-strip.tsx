'use client'

import { EmptyState } from '@/components/dashboard'
import { Time } from '@/components/dashboard/relative-time'
import { Status } from '@/components/dashboard/status/Status'
import type { StatusValue } from '@/components/dashboard/status/vocabulary'
import { AuthDashboardProjects, AuthDashboardServices } from '@/routes'

import { RegionBody } from './region-body'

export type ServiceHealthState =
    | 'healthy'
    | 'degraded'
    | 'unhealthy'
    | 'unknown'

export interface ServiceHealthRow {
    serviceName: string
    status: ServiceHealthState
    /**
     * When the state was last observed — the latest deployment's time. `null`
     * when the service has never deployed. Nothing probes health yet, so this is
     * the only check age that exists.
     */
    lastCheck: string | Date | null | undefined
}

/**
 * The health enum is the API's; the words and tones stay in the one status
 * table. Mapping the value (not the word) is the contract bridge until the
 * vocabulary grows this enum (`components/dashboard/status/vocabulary.ts`).
 */
const STATUS: Record<
    ServiceHealthState,
    { value: StatusValue<'serviceHealth'>; severity: number }
> = {
    unhealthy: { value: 'failing', severity: 0 },
    degraded: { value: 'warning', severity: 1 },
    unknown: { value: 'unknown', severity: 2 },
    healthy: { value: 'passing', severity: 3 },
}

/**
 * Service health as one strip, not an inventory: the count, the rows that need
 * a human (worst first), and a link to the full list. The status is the latest
 * *deployment outcome* — `health_checks` has no writer yet — and the age is
 * `lastCheck` mapped through, so every row can say when.
 *
 * A service with no check reads "not probed" in words; nothing here prints an
 * uptime share, because none is measured (`wave-4/13` D2, `wave-3/26` §3).
 */
export function ServiceHealthStrip({
    rows,
    loading,
    error,
    onRetry,
}: {
    rows: readonly ServiceHealthRow[]
    loading: boolean
    error: boolean
    onRetry: () => void
}) {
    const attention = rows
        .filter((row) => row.status !== 'healthy')
        .sort(
            (a, b) =>
                STATUS[a.status].severity - STATUS[b.status].severity ||
                a.serviceName.localeCompare(b.serviceName)
        )
    const worst = attention[0]
    const lamp = worst === undefined ? 'passing' : STATUS[worst.status].value

    return (
        <section aria-label="Service health" className="space-y-2">
            <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
                <h2 className="text-sm font-medium">Service health</h2>
                <p className="text-muted-foreground text-xs">
                    The latest deployment outcome; nothing probes health yet.
                </p>
            </div>
            <RegionBody
                loading={loading}
                error={error}
                onRetry={onRetry}
                errorTitle="Service health could not be loaded"
                label="Loading service health…"
                rows={1}
            >
                {rows.length === 0 ? (
                    <EmptyState
                        compact
                        title="No services are registered"
                        reason="A service appears here once its first deployment is recorded."
                        action={{
                            label: 'Go to projects',
                            href: AuthDashboardProjects(),
                        }}
                    />
                ) : (
                    <div className="space-y-2">
                        <p className="flex flex-wrap items-center gap-x-2 text-sm">
                            <Status
                                model="serviceHealth"
                                value={lamp}
                                form="dot"
                            />
                            {attention.length === 0 ? (
                                <span>
                                    No service needs attention ·{' '}
                                    {rows.length} services
                                </span>
                            ) : (
                                <span>
                                    <span className="font-medium">
                                        Needs attention
                                    </span>{' '}
                                    · {attention.length} of {rows.length}{' '}
                                    services
                                    {worst === undefined ? null : (
                                        <>
                                            {' '}
                                            · {worst.serviceName}{' '}
                                            <Status
                                                model="serviceHealth"
                                                value={STATUS[worst.status].value}
                                                form="inline"
                                            />{' '}
                                            {checkAge(worst.lastCheck)}
                                        </>
                                    )}
                                </span>
                            )}
                        </p>
                        {attention.length === 0 ? null : (
                            <ul className="divide-border/50 max-w-2xl divide-y">
                                {attention.map((row) => (
                                    <li
                                        key={row.serviceName}
                                        className="flex items-center justify-between gap-3 py-1.5"
                                    >
                                        <span className="truncate text-sm">
                                            {row.serviceName}
                                        </span>
                                        <span className="flex shrink-0 items-center gap-3">
                                            <span className="text-muted-foreground text-xs tabular-nums">
                                                {checkAge(row.lastCheck)}
                                            </span>
                                            <Status
                                                model="serviceHealth"
                                                value={
                                                    STATUS[row.status].value
                                                }
                                            />
                                        </span>
                                    </li>
                                ))}
                            </ul>
                        )}
                        <AuthDashboardServices.Link className="text-muted-foreground hover:text-foreground inline-block text-xs underline underline-offset-2">
                            All services
                        </AuthDashboardServices.Link>
                    </div>
                )}
            </RegionBody>
        </section>
    )
}

/** "4 min ago" or the one honest alternative: nothing has checked it. */
function checkAge(lastCheck: ServiceHealthRow['lastCheck']) {
    if (lastCheck === null || lastCheck === undefined)
        return <span className="text-muted-foreground">not probed</span>
    return <Time iso={lastCheck} />
}
