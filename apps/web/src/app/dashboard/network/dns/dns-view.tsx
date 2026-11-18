'use client'

import { useSafeQueryParamStatesFromZod } from '@n0safe-labs/use-safe-query-param-states-from-zod'

import { PageFrame } from '@/components/dashboard'
import { useIngress } from '@/domains/reachability/hooks'
import { useCan } from '@/lib/access/permissions'
import { cn } from '@/lib/utils'

import { LaneRecords } from './_components/lane-records'
import { ProvidersPanel } from './_components/providers-panel'
import { ZonesPanel } from './_components/zones-panel'
import { Route as dnsRoute } from './route.info'

const TABS = [
    { id: 'zones', label: 'Zones' },
    { id: 'providers', label: 'Providers' },
] as const

/**
 * DNS — two views of one job: where names point (zones and their records) and
 * the provider accounts that can write them.
 *
 * The tab is a URL param, so a copied link or a reload restores the view
 * (`wave-4/05` D-07). Tabs push a history entry; the filters inside each panel
 * replace it. The lane records the reconciler planned are read-only evidence
 * under both tabs — they are not a third writer.
 */
export function NetworkDnsView() {
    const [query, setQuery] = useSafeQueryParamStatesFromZod(dnsRoute.search, {
        history: 'push',
    })
    const ingress = useIngress()
    const canWrite = useCan('dns.provider:write')

    const records = ingress.data?.dns ?? []
    const attention = records.filter((record) => record.status !== 'synced')

    return (
        <PageFrame
            template="list"
            eyebrow="Network"
            title="DNS"
            description="The records the lanes need, and the provider accounts that can write them. Zone records are edited here; a record no account can write is listed as manual, with exactly what to create."
        >
            <p className="text-muted-foreground text-sm tabular-nums">
                {ingress.isPending
                    ? 'Reading the lane records…'
                    : ingress.error !== null
                      ? 'The lane records could not be read.'
                      : `${String(records.length)} lane record set${records.length === 1 ? '' : 's'} · ${
                            attention.length === 0
                                ? 'all in sync'
                                : `${String(attention.length)} need attention`
                        }`}
            </p>

            <nav aria-label="DNS views" className="flex items-center gap-1">
                {TABS.map((tab) => {
                    const active = query.tab === tab.id
                    return (
                        <button
                            key={tab.id}
                            type="button"
                            aria-current={active ? 'page' : undefined}
                            onClick={() => {
                                setQuery({ tab: tab.id })
                            }}
                            className={cn(
                                'focus-visible:ring-ring inline-flex h-8 shrink-0 items-center rounded-lg px-3 text-sm font-medium whitespace-nowrap transition-colors focus-visible:ring-2 focus-visible:ring-offset-1 focus-visible:outline-none',
                                active
                                    ? 'bg-primary/10 text-primary ring-primary/20 ring-1'
                                    : 'text-muted-foreground hover:bg-muted/50 hover:text-foreground'
                            )}
                        >
                            {tab.label}
                        </button>
                    )
                })}
            </nav>

            {query.tab === 'providers' ? <ProvidersPanel /> : <ZonesPanel />}

            <section aria-labelledby="lane-records" className="space-y-2">
                <h2
                    id="lane-records"
                    className="text-sm font-medium tracking-wide"
                >
                    Lane records
                </h2>
                <p className="text-muted-foreground max-w-prose text-sm">
                    Planned from the enabled lanes. The reconciler writes these
                    through the account that owns each zone; one it cannot write
                    is printed with the exact record to create, and can be
                    adopted into the zone chosen in Zones.
                </p>
                <LaneRecords
                    records={records}
                    isLoading={ingress.isPending}
                    error={ingress.error}
                    onRetry={() => {
                        void ingress.refetch()
                    }}
                    adopt={{
                        providerId: query.provider,
                        zoneId: query.zone,
                        canWrite,
                        onDone: () => {
                            void ingress.refetch()
                        },
                    }}
                />
            </section>
        </PageFrame>
    )
}
