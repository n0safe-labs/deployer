'use client'

import { Button, Time } from '@deployer/ui/dashboard'

import {
    activeWindows,
    useMaintenanceOverview,
    type MaintenanceOverviewParams,
} from '@/domains/inbox/maintenance-hooks'
import { AppLink } from '@/lib/nav/app-link'

import {
    maintenancePolicyWords,
    maintenanceScopeWord,
    suppressedSummary,
} from './inbox-model'

/**
 * Active maintenance windows, or nothing.
 *
 * An empty answer renders no box at all — "no window" is not a state the
 * operator needs a panel for. A failed read instead names itself inline
 * with a retry, never an empty-looking success. The never-silence footnote
 * is read from the payload's policy, not restated here.
 */
function MaintenanceStripView({
    params,
}: {
    params: MaintenanceOverviewParams
}) {
    const query = useMaintenanceOverview(params)

    if (query.isError && query.data === undefined) {
        return (
            <div className="flex flex-wrap items-center gap-2 text-sm">
                <span>Maintenance status not checked</span>
                <Button
                    variant="secondary"
                    onClick={() => void query.refetch()}
                >
                    Retry
                </Button>
            </div>
        )
    }

    const data = query.data
    if (data === undefined) return null
    const windows = activeWindows(data)
    if (windows.length === 0) return null

    const neverWords = maintenancePolicyWords(data.suppressionPolicy.never)

    return (
        <section aria-label="Active maintenance windows" className="space-y-2">
            <ul className="space-y-1">
                {windows.map((window) => {
                    const until = window.until ?? window.endsAt
                    return (
                        <li
                            key={window.id}
                            className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm"
                        >
                            <span className="font-medium">{window.name}</span>
                            <span className="text-muted-foreground">
                                {maintenanceScopeWord(window)}
                            </span>
                            {until !== null ? (
                                <span className="text-muted-foreground">
                                    until <Time value={until} />
                                </span>
                            ) : null}
                            {window.reason !== null ? (
                                <span className="text-muted-foreground">
                                    {window.reason}
                                </span>
                            ) : null}
                            <span className="text-muted-foreground">
                                {suppressedSummary(window.suppressedCount)}
                            </span>
                        </li>
                    )
                })}
            </ul>
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs">
                {neverWords.length > 0 ? (
                    <span className="text-muted-foreground">
                        Windows never silence {neverWords.join(', ')}.
                    </span>
                ) : null}
                <AppLink
                    href="/settings/alerts"
                    className="font-medium hover:underline"
                >
                    Manage windows
                </AppLink>
            </div>
        </section>
    )
}

/** The inbox-page maintenance strip: every active window. */
export function MaintenanceStrip() {
    return <MaintenanceStripView params={{}} />
}

/** One service's maintenance strip, for the service page (manager mounts it). */
export function ServiceMaintenanceStrip({ serviceId }: { serviceId: string }) {
    return <MaintenanceStripView params={{ serviceId }} />
}
