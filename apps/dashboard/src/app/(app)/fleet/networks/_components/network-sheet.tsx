'use client'

import { useState } from 'react'

import { useDisconnectAttachment } from '@/domains/swarm/hooks'
import type { NetworkRow } from '@/domains/swarm/hooks'
import type { NetworkAttachment } from '@/domains/swarm/mock-data'

import {
    Badge,
    Button,
    ConfirmDialog,
    DataTable,
    EmptyState,
    InlineAlert,
    KeyValueList,
    Sheet,
    SheetContent,
    Time,
} from '@deployer/ui/dashboard'

/** Everything about one network: its facts, what is attached, and the two things you can do. */
export function NetworkSheet({
    network,
    attachments,
    onClose,
    onRemove,
}: {
    network: NetworkRow
    attachments: readonly NetworkAttachment[]
    onClose: () => void
    onRemove: (network: NetworkRow) => void
}) {
    const disconnect = useDisconnectAttachment()
    const [leaving, setLeaving] = useState<NetworkAttachment | null>(null)
    const blocked = network.builtin
        ? `${network.name} is built into the engine and cannot be removed.`
        : network.attached > 0
          ? `Disconnect the ${String(network.attached)} ${network.attached === 1 ? 'attachment' : 'attachments'} below before removing this network.`
          : null

    return (
        <>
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
                    footer={
                        <Button
                            variant="danger"
                            disabled={blocked !== null}
                            onClick={() => onRemove(network)}
                        >
                            Remove network
                        </Button>
                    }
                >
                    <div className="space-y-6">
                        {blocked ? (
                            <InlineAlert tone="info" title="Cannot remove yet">
                                {blocked}
                            </InlineAlert>
                        ) : null}
                        <KeyValueList
                            items={[
                                { label: 'Network id', value: network.id, mono: true },
                                { label: 'Driver', value: network.driver },
                                { label: 'Scope', value: network.scope },
                                {
                                    label: 'Subnet',
                                    value: network.subnet === null ? null : network.subnet,
                                    mono: true,
                                },
                                {
                                    label: 'Gateway',
                                    value: network.gateway === null ? null : network.gateway,
                                    mono: true,
                                },
                                { label: 'Attachable', value: network.attachable ? 'Yes' : 'No' },
                                {
                                    label: 'Encryption',
                                    value:
                                        network.driver === 'overlay'
                                            ? network.encrypted
                                                ? 'Data plane encrypted'
                                                : 'Not encrypted'
                                            : null,
                                },
                                { label: 'Created', value: <Time value={network.createdAt} /> },
                            ]}
                        />
                        <section aria-label="Attachments" className="space-y-2">
                            <h3 className="text-sm font-medium">
                                Attached services and containers{' '}
                                <Badge className="ml-1">{String(attachments.length)}</Badge>
                            </h3>
                            <DataTable
                                caption={`Attachments of ${network.name}`}
                                rows={attachments}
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
                                        id: 'kind',
                                        header: 'Kind',
                                        cell: (attachment) =>
                                            attachment.kind === 'service' ? 'Service' : 'Container',
                                    },
                                    {
                                        id: 'ip',
                                        header: 'IP address',
                                        cell: (attachment) => (
                                            <span className="font-mono text-xs">{attachment.ip}</span>
                                        ),
                                    },
                                    {
                                        id: 'action',
                                        header: 'Action',
                                        align: 'end',
                                        cell: (attachment) => (
                                            <Button
                                                size="sm"
                                                variant="quiet"
                                                onClick={() => setLeaving(attachment)}
                                            >
                                                Disconnect
                                            </Button>
                                        ),
                                    },
                                ]}
                                empty={
                                    <EmptyState
                                        title="Nothing attached"
                                        hint="Services and containers appear here when they join this network."
                                    />
                                }
                            />
                        </section>
                    </div>
                </SheetContent>
            </Sheet>
            {leaving ? (
                <ConfirmDialog
                    open
                    onOpenChange={(open) => {
                        if (!open) setLeaving(null)
                    }}
                    title={`Disconnect ${leaving.name} from ${leaving.network}?`}
                    consequence={
                        leaving.kind === 'service'
                            ? 'Its tasks lose this network and can no longer reach, or be reached by, services on it by name. Traffic in flight is dropped.'
                            : 'The container loses its address on this network. Connections in flight are dropped.'
                    }
                    confirmLabel="Disconnect"
                    pending={disconnect.pending}
                    onConfirm={() => disconnect.mutateAsync(leaving)}
                />
            ) : null}
        </>
    )
}
