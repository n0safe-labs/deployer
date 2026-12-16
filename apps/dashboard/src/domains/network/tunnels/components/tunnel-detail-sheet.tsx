'use client'

import type { NetworkTunnel } from '@deployer/bff-contracts'
import {
    Badge,
    Button,
    DataTable,
    EmptyState,
    InlineAlert,
    KeyValueList,
    Sheet,
    SheetContent,
    SkeletonCard,
    Time,
} from '@deployer/ui/dashboard'

import { useNetworkTunnelDetail } from '../../hooks'

import {
    connectorLabel,
    connectorsSummary,
    healthSentence,
    tunnelLabel,
    tunnelNotCheckedLabels,
    tunnelRouteLabel,
} from '../models/tunnel-model'

/** Real provider detail for one tunnel: connectors, configured ingress routes, health and errors. */
export function TunnelDetailSheet({
    providerId,
    tunnel,
    onClose,
}: {
    providerId: string
    tunnel: NetworkTunnel
    onClose: () => void
}) {
    const query = useNetworkTunnelDetail({
        providerId,
        tunnelId: tunnel.id,
    })
    const detail = query.data
    const label = tunnelLabel(tunnel)
    return (
        <Sheet
            open
            onOpenChange={(open) => {
                if (!open) onClose()
            }}
        >
            <SheetContent
                size="lg"
                title={`${label} details`}
                description="Connectors, configured ingress routes and health as the provider reports them."
            >
                {query.isPending ? <SkeletonCard lines={4} /> : null}
                {query.isError ? (
                    <InlineAlert
                        tone="danger"
                        title="Could not read tunnel details"
                        action={
                            <Button
                                size="sm"
                                onClick={() => void query.refetch()}
                            >
                                Try again
                            </Button>
                        }
                    >
                        {query.error instanceof Error
                            ? query.error.message
                            : 'The provider did not answer.'}
                    </InlineAlert>
                ) : null}
                {detail !== undefined ? (
                    <div className="space-y-6">
                        {detail.error === null ? null : (
                            <InlineAlert
                                tone="warn"
                                title="Provider read issue"
                            >
                                {detail.error}
                            </InlineAlert>
                        )}
                        {detail.notChecked.length > 0 ? (
                            <InlineAlert
                                tone="info"
                                title="Not all data was available"
                            >
                                <ul className="list-disc space-y-1 pl-5">
                                    {tunnelNotCheckedLabels(
                                        detail.notChecked
                                    ).map((line) => (
                                        <li key={line}>{line}</li>
                                    ))}
                                </ul>
                            </InlineAlert>
                        ) : null}
                        <KeyValueList
                            items={[
                                {
                                    label: 'Status',
                                    value:
                                        detail.tunnel?.status ?? tunnel.status,
                                },
                                {
                                    label: 'Health',
                                    value: healthSentence({
                                        status: detail.health.status,
                                        connections: detail.health.connections,
                                    }),
                                },
                                {
                                    label: 'Checked',
                                    value: (
                                        <Time value={detail.health.checkedAt} />
                                    ),
                                },
                                {
                                    label: 'Connectors',
                                    value: connectorsSummary(detail.connectors),
                                },
                                {
                                    label: 'Traffic',
                                    value: detail.traffic.available
                                        ? 'Reported by provider'
                                        : detail.traffic.detail,
                                },
                            ]}
                        />

                        <section aria-label="Connectors" className="space-y-2">
                            <h3 className="text-sm font-medium">
                                Connectors{' '}
                                <Badge className="ml-1">
                                    {String(detail.connectors.length)}
                                </Badge>
                            </h3>
                            {detail.notChecked.includes('connections') &&
                            detail.health.error !== null ? (
                                <InlineAlert
                                    tone="warn"
                                    title="Connections not read"
                                >
                                    {detail.health.error}
                                </InlineAlert>
                            ) : null}
                            <DataTable
                                caption="Tunnel connectors"
                                rows={detail.connectors.map(
                                    (connector, index) => ({
                                        ...connector,
                                        rowId:
                                            connector.id ??
                                            `connector-${String(index)}`,
                                    })
                                )}
                                getRowId={(connector) => connector.rowId}
                                minWidth={560}
                                maxHeight="none"
                                columns={[
                                    {
                                        id: 'client',
                                        header: 'Client',
                                        primary: true,
                                        cell: (connector) =>
                                            connectorLabel(connector),
                                    },
                                    {
                                        id: 'colo',
                                        header: 'Data centre',
                                        cell: (connector) =>
                                            connector.coloName ?? '—',
                                    },
                                    {
                                        id: 'version',
                                        header: 'Version',
                                        cell: (connector) =>
                                            connector.clientVersion ?? '—',
                                    },
                                    {
                                        id: 'origin',
                                        header: 'Origin',
                                        cell: (connector) =>
                                            connector.originIp ?? '—',
                                    },
                                    {
                                        id: 'opened',
                                        header: 'Opened',
                                        cell: (connector) =>
                                            connector.openedAt === null ? (
                                                '—'
                                            ) : (
                                                <Time
                                                    value={connector.openedAt}
                                                />
                                            ),
                                    },
                                ]}
                                empty={
                                    <EmptyState
                                        title="No connector reported"
                                        hint="Start cloudflared with this tunnel's token to connect it."
                                    />
                                }
                            />
                        </section>

                        <section
                            aria-label="Ingress routes"
                            className="space-y-2"
                        >
                            <h3 className="text-sm font-medium">
                                Ingress routes{' '}
                                <Badge className="ml-1">
                                    {String(detail.routes.length)}
                                </Badge>
                            </h3>
                            {detail.routesError !== null ? (
                                <InlineAlert
                                    tone="warn"
                                    title="Routes not read"
                                >
                                    {detail.routesError}
                                </InlineAlert>
                            ) : null}
                            <DataTable
                                caption="Tunnel ingress routes"
                                rows={detail.routes.map((route, index) => ({
                                    ...route,
                                    rowId: `${route.hostname ?? '*'}:${route.path ?? ''}:${route.service}:${String(index)}`,
                                }))}
                                getRowId={(route) => route.rowId}
                                minWidth={480}
                                maxHeight="none"
                                columns={[
                                    {
                                        id: 'route',
                                        header: 'Route',
                                        primary: true,
                                        cell: (route) =>
                                            tunnelRouteLabel(route),
                                    },
                                    {
                                        id: 'service',
                                        header: 'Service',
                                        cell: (route) => (
                                            <span className="font-mono text-xs">
                                                {route.service}
                                            </span>
                                        ),
                                    },
                                ]}
                                empty={
                                    <EmptyState
                                        title="No ingress rule configured"
                                        hint="The tunnel has no hostname routing rules yet."
                                    />
                                }
                            />
                        </section>
                    </div>
                ) : null}
            </SheetContent>
        </Sheet>
    )
}
