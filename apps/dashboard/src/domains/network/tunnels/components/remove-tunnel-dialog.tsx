'use client'

import type { NetworkTunnel } from '@deployer/bff-contracts'
import { ConfirmDialog } from '@deployer/ui/dashboard'

import { useRemoveTunnel } from '../../hooks'

import {
    recordTarget,
    removalImpact,
    tunnelLabel,
} from '../models/tunnel-model'

import type { EdgeContext } from './tunnel-card'

/**
 * Confirm deleting a tunnel. The consequence comes first. A tunnel that carries the public edge
 * takes the public lane down, so the dialog lists the DNS records and routes that stop answering
 * and asks for the tunnel's name; any other tunnel needs a plain confirm.
 */
export function RemoveTunnelDialog({
    providerId,
    providerName,
    tunnel,
    edge,
    onClose,
}: {
    providerId: string
    providerName: string
    /** The tunnel being deleted; null keeps the dialog closed. */
    tunnel: NetworkTunnel | null
    edge: EdgeContext
    onClose: () => void
}) {
    const remove = useRemoveTunnel()
    const impact =
        tunnel === null
            ? null
            : removalImpact(tunnel, edge.lane, edge.records, edge.routes)
    const unknownEdge =
        tunnel?.usedByStack === true &&
        (edge.lanesNotChecked || edge.lane === null)
    return (
        <ConfirmDialog
            open={tunnel !== null}
            onOpenChange={(open) => {
                if (!open) onClose()
            }}
            title={`Delete the tunnel ${tunnel === null ? '' : tunnelLabel(tunnel)}?`}
            consequence={
                impact === null
                    ? ''
                    : `${impact.sentence} It is deleted in ${providerName}.`
            }
            confirmLabel="Delete the tunnel"
            confirmPhrase={impact?.phrase ?? undefined}
            pending={remove.pending}
            onConfirm={() =>
                tunnel === null
                    ? undefined
                    : remove.mutateAsync({ providerId, id: tunnel.id })
            }
        >
            {!impact?.takesLaneDown ? null : unknownEdge ? (
                <p>
                    The lanes could not be read, so the records and routes that
                    stop answering are not listed.
                </p>
            ) : (
                <>
                    <div>
                        <p className="text-foreground font-medium">
                            DNS records that stop pointing here (
                            {String(impact.records.length)})
                        </p>
                        {impact.records.length === 0 ? (
                            <p>None.</p>
                        ) : (
                            <ul className="list-disc space-y-1 pl-5">
                                {impact.records.map((record) => (
                                    <li
                                        key={`${record.name}:${record.type}`}
                                        className="font-mono break-all"
                                    >
                                        {record.name} → {recordTarget(record)}
                                    </li>
                                ))}
                            </ul>
                        )}
                    </div>
                    <div>
                        <p className="text-foreground font-medium">
                            Routes that stop answering (
                            {String(impact.routes.length)})
                        </p>
                        {impact.routes.length === 0 ? (
                            <p>None.</p>
                        ) : (
                            <ul className="max-h-40 list-disc space-y-1 overflow-y-auto pl-5">
                                {impact.routes.map((route) => (
                                    <li
                                        key={`${route.serviceId}:${String(route.port)}`}
                                        className="font-mono break-all"
                                    >
                                        {route.host}
                                    </li>
                                ))}
                            </ul>
                        )}
                    </div>
                </>
            )}
        </ConfirmDialog>
    )
}
