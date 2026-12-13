'use client'

import {
    Badge,
    DataTable,
    EmptyState,
    InlineAlert,
    KeyValueList,
    Sheet,
    SheetContent,
    Time,
} from '@deployer/ui/dashboard'

import type { FleetNetwork } from '@/domains/fleet/hooks/swarm-hooks'

/** Everything the API reports about one network and what is attached to it. */
export function NetworkSheet({
    network,
    onClose,
}: {
    network: FleetNetwork
    onClose: () => void
}) {
    return (
        <Sheet
            open
            onOpenChange={(open) => {
                if (!open) onClose()
            }}
        >
            <SheetContent
                size="lg"
                title={network.name}
                description={`${network.driver === 'overlay' ? 'Overlay' : network.driver === 'bridge' ? 'Bridge' : 'Host'} network, ${network.scope === 'swarm' ? 'spans the swarm' : 'local to this node'}.`}
            >
                <div className="space-y-6">
                    <InlineAlert tone="info" title="Read only">
                        The API does not serve network writes yet. Creating,
                        connecting, disconnecting and removing a network are
                        unavailable from this console.
                    </InlineAlert>
                    <KeyValueList
                        items={[
                            {
                                label: 'Network id',
                                value: network.id,
                                mono: true,
                            },
                            { label: 'Driver', value: network.driver },
                            { label: 'Scope', value: network.scope },
                            {
                                label: 'Subnet',
                                value: network.subnet ?? null,
                                mono: true,
                            },
                            {
                                label: 'Gateway',
                                value: network.gateway ?? null,
                                mono: true,
                            },
                            {
                                label: 'Attachable',
                                value: network.attachable ? 'Yes' : 'No',
                            },
                            {
                                label: 'Internal',
                                value: network.internal ? 'Yes' : 'No',
                            },
                            {
                                label: 'Created',
                                value: <Time value={network.createdAt} />,
                            },
                        ]}
                    />
                    <section aria-label="Attachments" className="space-y-2">
                        <h3 className="text-sm font-medium">
                            Attached containers{' '}
                            <Badge className="ml-1">
                                {String(network.attachments.length)}
                            </Badge>
                        </h3>
                        <DataTable
                            caption={`Attachments of ${network.name}`}
                            rows={network.attachments}
                            getRowId={(attachment) => attachment.id}
                            minWidth={440}
                            maxHeight="none"
                            columns={[
                                {
                                    id: 'name',
                                    header: 'Name',
                                    primary: true,
                                    cell: (attachment) => attachment.name,
                                },
                                {
                                    id: 'id',
                                    header: 'Container id',
                                    cell: (attachment) => (
                                        <span className="font-mono text-xs">
                                            {attachment.containerId ?? '—'}
                                        </span>
                                    ),
                                },
                            ]}
                            empty={
                                <EmptyState
                                    title="Nothing attached"
                                    hint="Containers appear here when they join this network."
                                />
                            }
                        />
                    </section>
                </div>
            </SheetContent>
        </Sheet>
    )
}
