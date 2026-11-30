'use client'

import { useState } from 'react'

import { ExposureLabel, PortChip } from '@/domains/topology/components/atoms'
import { disconnect, revokeAccess, unshare } from '@/domains/topology/shared-store'
import {
    consumersWithoutGrant,
    crossingConsumers,
    GRANT_SCOPE_LABEL,
    type SharedConsumer,
    type SharedGrant,
    type SharedService,
} from '@/domains/topology/shared'
import { useMockMutation } from '@/mocks/use-mock'

import {
    Badge,
    Button,
    ConfirmDialog,
    InlineAlert,
    KeyValueList,
    Panel,
    Sheet,
    SheetContent,
    StatusMark,
} from '@deployer/ui/dashboard'

const STATUS = {
    live: { tone: 'live', word: 'Running' },
    idle: { tone: 'idle', word: 'Stopped' },
    fault: { tone: 'fault', word: 'Failing' },
} as const

/** A shared service in full: who owns it, what it holds, who may use it and who does. */
export function DetailSheet({
    service,
    onClose,
    onGrant,
}: {
    service: SharedService
    onClose: () => void
    onGrant: () => void
}) {
    const [revoking, setRevoking] = useState<SharedGrant | null>(null)
    const [disconnecting, setDisconnecting] = useState<SharedConsumer | null>(null)
    const [unsharing, setUnsharing] = useState(false)

    const revoke = useMockMutation<SharedGrant, number>({
        label: 'Revoke access',
        success: (lost, grant) =>
            lost === 0
                ? `${grant.projectName} no longer has access`
                : `${grant.projectName} no longer has access; ${String(lost)} ${lost === 1 ? 'connection was' : 'connections were'} closed`,
        run: (grant) => revokeAccess(service.id, grant.id),
    })
    const cut = useMockMutation<SharedConsumer>({
        label: 'Disconnect service',
        success: (_, consumer) => `${consumer.serviceName} disconnected`,
        run: (consumer) => {
            disconnect(service.id, consumer.id)
        },
    })
    const stop = useMockMutation<void>({
        label: 'Stop sharing',
        success: `${service.name} is no longer shared`,
        run: () => {
            unshare(service.id)
        },
        onSuccess: onClose,
    })

    const stray = consumersWithoutGrant(service)
    const crossing = crossingConsumers(service)
    const status = STATUS[service.status]

    return (
        <>
            <Sheet
                open
                onOpenChange={(open) => {
                    if (!open) onClose()
                }}
            >
                <SheetContent
                    title={service.name}
                    description={service.description}
                    size="lg"
                    footer={
                        <>
                            <Button
                                variant="danger"
                                onClick={() => {
                                    setUnsharing(true)
                                }}
                            >
                                Stop sharing
                            </Button>
                            <Button variant="primary" onClick={onGrant}>
                                Grant access
                            </Button>
                        </>
                    }
                >
                    <div className="space-y-4">
                        {crossing.length > 0 ? (
                            <InlineAlert tone="warn" title="Environments are crossing">
                                {service.backing === 'production'
                                    ? `${crossing.map((c) => `${c.serviceName} (${c.projectName}, ${c.envName})`).join(', ')} read production data from a non-production environment.`
                                    : `${crossing.map((c) => `${c.serviceName} (${c.projectName}, ${c.envName})`).join(', ')} depend on a non-production service from production.`}
                            </InlineAlert>
                        ) : null}
                        {stray.length > 0 ? (
                            <InlineAlert tone="danger" title="Connected without a grant">
                                {stray.map((c) => c.serviceName).join(', ')} connect without a grant covering them.
                                Disconnect them or grant access.
                            </InlineAlert>
                        ) : null}

                        <Panel padded>
                            <KeyValueList
                                items={[
                                    { label: 'Status', value: <StatusMark {...status} /> },
                                    { label: 'Owner project', value: service.ownerName },
                                    { label: 'Reaches', value: <ExposureLabel exposure={service.exposure} /> },
                                    {
                                        label: 'Holds',
                                        value: service.backing === 'production' ? 'Production data' : 'Non-production data',
                                    },
                                    { label: 'Image', value: service.image, mono: true },
                                    {
                                        label: 'Ports',
                                        value: (
                                            <span className="flex flex-wrap gap-1.5">
                                                {service.ports.map((port) => (
                                                    <PortChip key={`${String(port.number)}/${port.protocol}`} port={port} />
                                                ))}
                                            </span>
                                        ),
                                    },
                                ]}
                            />
                        </Panel>

                        <Panel title="Who may consume it" meta={String(service.grants.length)}>
                            {service.grants.length === 0 ? (
                                <p className="text-muted-foreground px-4 py-3 text-sm">
                                    No project has a grant. Grant access to let a project connect.
                                </p>
                            ) : (
                                <ul className="divide-border divide-y text-sm">
                                    {service.grants.map((grant) => (
                                        <li key={grant.id} className="flex items-center justify-between gap-3 px-4 py-2">
                                            <span className="min-w-0">
                                                <span className="font-medium">{grant.projectName}</span>{' '}
                                                <Badge>{GRANT_SCOPE_LABEL[grant.scope]}</Badge>
                                            </span>
                                            <Button
                                                size="sm"
                                                variant="quiet"
                                                aria-label={`Revoke access for ${grant.projectName}`}
                                                onClick={() => {
                                                    setRevoking(grant)
                                                }}
                                            >
                                                Revoke
                                            </Button>
                                        </li>
                                    ))}
                                </ul>
                            )}
                        </Panel>

                        <Panel title="Who consumes it" meta={String(service.consumers.length)}>
                            {service.consumers.length === 0 ? (
                                <p className="text-muted-foreground px-4 py-3 text-sm">
                                    No service connects to it yet.
                                </p>
                            ) : (
                                <ul className="divide-border divide-y text-sm">
                                    {service.consumers.map((consumer) => (
                                        <li key={consumer.id} className="flex items-center justify-between gap-3 px-4 py-2">
                                            <span className="min-w-0">
                                                <span className="font-medium">{consumer.serviceName}</span>
                                                <span className="text-muted-foreground block text-xs">
                                                    {consumer.projectName}, {consumer.envName}
                                                </span>
                                            </span>
                                            <Button
                                                size="sm"
                                                variant="quiet"
                                                aria-label={`Disconnect ${consumer.serviceName} from ${service.name}`}
                                                onClick={() => {
                                                    setDisconnecting(consumer)
                                                }}
                                            >
                                                Disconnect
                                            </Button>
                                        </li>
                                    ))}
                                </ul>
                            )}
                        </Panel>
                    </div>
                </SheetContent>
            </Sheet>

            <ConfirmDialog
                open={revoking !== null}
                onOpenChange={(open) => {
                    if (!open) setRevoking(null)
                }}
                title={`Revoke access for ${revoking?.projectName ?? ''}?`}
                consequence="Its services that connect only because of this grant are disconnected at once."
                confirmLabel="Revoke access"
                destructive
                pending={revoke.pending}
                onConfirm={() => (revoking ? revoke.mutateAsync(revoking) : undefined)}
            />
            <ConfirmDialog
                open={disconnecting !== null}
                onOpenChange={(open) => {
                    if (!open) setDisconnecting(null)
                }}
                title={`Disconnect ${disconnecting?.serviceName ?? ''}?`}
                consequence={`It loses its connection to ${service.name}. Its grant stays, so it can connect again.`}
                confirmLabel="Disconnect"
                destructive
                pending={cut.pending}
                onConfirm={() => (disconnecting ? cut.mutateAsync(disconnecting) : undefined)}
            />
            <ConfirmDialog
                open={unsharing}
                onOpenChange={setUnsharing}
                title={`Stop sharing ${service.name}?`}
                consequence={
                    service.consumers.length === 0
                        ? 'It becomes private to its project again. Nothing is deleted.'
                        : `${String(service.consumers.length)} connected ${service.consumers.length === 1 ? 'service loses' : 'services lose'} access. Nothing is deleted.`
                }
                confirmLabel="Stop sharing"
                destructive
                pending={stop.pending}
                onConfirm={() => stop.mutateAsync()}
            />
        </>
    )
}
