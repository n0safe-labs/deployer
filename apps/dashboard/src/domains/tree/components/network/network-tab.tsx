'use client'

import type { Route } from 'next'
import { usePathname, useRouter } from 'next/navigation'
import { useEffect, useState, type ReactNode } from 'react'

import { EmptyState, Select } from '@deployer/ui/dashboard'

import { pathOfNode, servicesBelow } from '../../core/path'
import { useTree } from '../../core/store'

import { BindingsPanel } from './bindings-panel'
import { ConnectionTester } from './connection-tester'
import { isNetworkPage, NetworkNav, type NetworkPage } from './network-nav'
import { NetworkOverview } from './network-overview'
import { PoliciesPanel } from './policies-panel'
import { PortsPanel } from './ports-panel'
import { ReachMatrix } from './reach-matrix'
import { RoutingPanel } from './routing-panel'
import { useNetworkSummary } from './use-network-summary'

/** Ports and bindings belong to one service: pick which one, then show its panel. */
function PerService({
    groupId,
    noun,
    children,
}: {
    groupId: string
    noun: string
    children: (serviceId: string) => ReactNode
}) {
    const { state } = useTree()
    const [chosen, setChosen] = useState('')
    const services = servicesBelow(state, groupId)
        .map((service) => ({
            id: service.id,
            path: pathOfNode(state, service.id),
        }))
        .sort((a, b) => a.path.localeCompare(b.path))
    const selected =
        services.find((entry) => entry.id === chosen) ?? services[0]
    if (selected === undefined) {
        return (
            <EmptyState
                title="No service yet"
                hint={`Add a service to this group, then manage its ${noun} here.`}
            />
        )
    }
    return (
        <div className="space-y-4">
            <div className="max-w-md space-y-1.5">
                <label
                    htmlFor="network-service"
                    className="block text-sm font-medium"
                >
                    Service
                </label>
                <Select
                    id="network-service"
                    value={selected.id}
                    options={services.map((entry) => ({
                        value: entry.id,
                        label: entry.path,
                    }))}
                    onValueChange={setChosen}
                />
            </div>
            {children(selected.id)}
        </div>
    )
}

/**
 * Everything about how this group's services reach each other and the internet, one page at a
 * time. The page is kept in `?net=`, beside `?tab=network`, so a link opens it directly.
 */
export function NetworkTab({
    groupId,
    readOnly = false,
    onNavigate,
}: {
    groupId: string
    readOnly?: boolean
    onNavigate?: ((target: string) => void) | undefined
}) {
    const router = useRouter()
    const pathname = usePathname()
    const summary = useNetworkSummary(groupId)
    const [page, setPage] = useState<NetworkPage>('overview')

    useEffect(() => {
        const wanted = new URLSearchParams(window.location.search).get('net')
        // eslint-disable-next-line react-hooks/set-state-in-effect -- ?net= is only readable in the browser; select the page after hydration
        if (wanted !== null && isNetworkPage(wanted)) setPage(wanted)
    }, [])

    const select = (next: NetworkPage) => {
        setPage(next)
        // Only `tab` and `net` are ours: anything else in the address stays as it is.
        const params = new URLSearchParams(window.location.search)
        params.set('tab', 'network')
        params.set('net', next)
        // Runtime pathname from usePathname is an in-app route; query built dynamically, no builder covers arbitrary current pathname.
        router.replace(`${pathname}?${params.toString()}` as Route, {
            scroll: false,
        })
    }

    return (
        <div className="grid gap-6 lg:grid-cols-[13rem_minmax(0,1fr)]">
            <NetworkNav
                page={page}
                onSelect={select}
                counts={{
                    policies: summary.rules,
                    routes: summary.publicRoutes,
                    ports: summary.ports,
                    bindings: summary.bindings,
                }}
            />
            <div className="min-w-0 space-y-6">
                {page === 'overview' ? (
                    <NetworkOverview
                        groupId={groupId}
                        summary={summary}
                        readOnly={readOnly}
                        onSelectPage={select}
                        onNavigate={onNavigate}
                    />
                ) : null}
                {page === 'reach' ? (
                    <>
                        <ReachMatrix groupId={groupId} />
                        <ConnectionTester groupId={groupId} />
                    </>
                ) : null}
                {page === 'policies' ? (
                    <PoliciesPanel groupId={groupId} readOnly={readOnly} />
                ) : null}
                {page === 'routes' ? <RoutingPanel groupId={groupId} /> : null}
                {page === 'ports' ? (
                    <PerService groupId={groupId} noun="ports">
                        {(serviceId) => (
                            <PortsPanel key={serviceId} serviceId={serviceId} />
                        )}
                    </PerService>
                ) : null}
                {page === 'bindings' ? (
                    <PerService groupId={groupId} noun="bindings">
                        {(serviceId) => (
                            <BindingsPanel
                                key={serviceId}
                                serviceId={serviceId}
                            />
                        )}
                    </PerService>
                ) : null}
            </div>
        </div>
    )
}
