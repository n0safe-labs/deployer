'use client'

import { useEffect, useRef } from 'react'

import type {
    FleetNode,
    FleetNodeLifecycleAction,
    FleetNodeLifecycleState,
} from '@deployer/bff-contracts'
import {
    Button,
    Dialog,
    DialogContent,
    InlineAlert,
    errorMessage,
} from '@deployer/ui/dashboard'

import {
    useApplyNodeLifecycle,
    usePreviewNodeLifecycle,
} from '@/domains/fleet/hooks'
import {
    NODE_ACTION_COPY,
    formatCpu,
    formatMemoryMb,
} from '@/domains/fleet/models/labels'

/**
 * Drain / pause / activate, preview-first (D01 Feature 1).
 *
 * Opening the dialog PREVIEWS the action against the fleet service: affected
 * services, replacement capacity elsewhere, anything that would be stranded,
 * and the typed refusal when the action is not allowed. The confirm button
 * arms only on an allowed preview, and apply carries the preview's own
 * single-use confirm token — the client never invents one. A refusal reason
 * is rendered verbatim from the server, never reworded here.
 */

const STATE_WORD: Record<FleetNodeLifecycleState, string> = {
    active: 'Accepts new work',
    paused: 'Paused (running work stays)',
    draining: 'Draining',
}

export function NodeLifecycleDialog({
    node,
    action,
    onClose,
}: {
    node: FleetNode
    action: FleetNodeLifecycleAction
    onClose: () => void
}) {
    const copy = NODE_ACTION_COPY[action]
    const preview = usePreviewNodeLifecycle()
    const apply = useApplyNodeLifecycle(action)
    const requested = useRef(false)

    useEffect(() => {
        if (requested.current) return
        requested.current = true
        preview.mutate({ nodeId: node.id, action })
    }, [node.id, action, preview])

    const data = preview.data
    const token = data?.confirmToken ?? null
    const canConfirm =
        data !== undefined && data.allowed && token !== null && !apply.pending

    return (
        <Dialog
            open
            onOpenChange={(open) => {
                if (!open) onClose()
            }}
        >
            <DialogContent
                title={`${copy.button} (${node.name})?`}
                footer={
                    <>
                        <Button variant="secondary" onClick={onClose}>
                            Cancel
                        </Button>
                        <Button
                            variant={copy.destructive ? 'danger' : 'primary'}
                            loading={apply.pending}
                            disabled={!canConfirm}
                            onClick={() => {
                                if (token === null) return
                                apply.mutate(
                                    { nodeId: node.id, confirmToken: token },
                                    { onSuccess: onClose }
                                )
                            }}
                        >
                            {copy.button}
                        </Button>
                    </>
                }
            >
                <div className="space-y-4 text-sm">
                    {preview.isPending ? (
                        <p className="text-muted-foreground">
                            Checking the consequences on the fleet…
                        </p>
                    ) : preview.error !== null ? (
                        <InlineAlert tone="danger" title="Preview failed">
                            {errorMessage(preview.error)}
                        </InlineAlert>
                    ) : data === undefined ? null : (
                        <>
                            <p>{data.summary}</p>
                            <p className="text-muted-foreground">
                                Currently: {STATE_WORD[data.currentState]}
                                {data.willEvict
                                    ? ' — its running tasks will move to other nodes.'
                                    : ' — its running tasks stay where they are.'}
                            </p>

                            {data.affectedServices === null ? (
                                <InlineAlert
                                    tone="warn"
                                    title="Affected services not checked"
                                >
                                    {data.affectedServicesUnavailableReason ??
                                        'Placement could not be read.'}
                                </InlineAlert>
                            ) : data.affectedServices.length === 0 ? (
                                <p className="text-muted-foreground">
                                    No services run on this node.
                                </p>
                            ) : (
                                <div className="space-y-1">
                                    <p className="font-medium">
                                        Services on this node
                                    </p>
                                    <ul className="text-muted-foreground list-disc ps-5">
                                        {data.affectedServices.map(
                                            (service) => (
                                                <li key={service.serviceId}>
                                                    {service.serviceName}:{' '}
                                                    {service.replicasOnNode}{' '}
                                                    replica
                                                    {service.replicasOnNode ===
                                                    1
                                                        ? ''
                                                        : 's'}
                                                    {service.totalRunningTasks ===
                                                    null
                                                        ? ''
                                                        : ` of ${String(service.totalRunningTasks)} running`}
                                                </li>
                                            )
                                        )}
                                    </ul>
                                </div>
                            )}

                            {data.replacementCapacity === null ? (
                                <p className="text-muted-foreground">
                                    Replacement capacity on other nodes was not
                                    checked.
                                </p>
                            ) : data.replacementCapacity.length === 0 ? (
                                <p className="text-muted-foreground">
                                    No other node can take new work.
                                </p>
                            ) : (
                                <div className="space-y-1">
                                    <p className="font-medium">
                                        Replacement capacity elsewhere
                                    </p>
                                    <ul className="text-muted-foreground list-disc ps-5">
                                        {data.replacementCapacity.map(
                                            (entry) => (
                                                <li key={entry.nodeId}>
                                                    {entry.nodeId.slice(0, 8)}:{' '}
                                                    {entry.cpuHeadroomMillicores ===
                                                    null
                                                        ? 'CPU headroom unknown'
                                                        : `${formatCpu(entry.cpuHeadroomMillicores)} CPU free`}
                                                    {', '}
                                                    {entry.memoryHeadroomMb ===
                                                    null
                                                        ? 'memory headroom unknown'
                                                        : `${formatMemoryMb(entry.memoryHeadroomMb)} memory free`}
                                                    {entry.reason === null
                                                        ? ''
                                                        : ` (${entry.reason})`}
                                                </li>
                                            )
                                        )}
                                    </ul>
                                </div>
                            )}

                            {data.strandedServices.length > 0 ? (
                                <InlineAlert
                                    tone="danger"
                                    title="Would go unavailable"
                                >
                                    {data.strandedServices
                                        .map(
                                            (service) =>
                                                `${service.serviceName} (${String(service.replicasOnNode)} replicas, all here)`
                                        )
                                        .join(', ')}
                                </InlineAlert>
                            ) : null}

                            {!data.allowed ? (
                                <InlineAlert tone="danger" title="Refused">
                                    {data.refusalReason ??
                                        'The fleet service refused this action.'}
                                </InlineAlert>
                            ) : (
                                <p className="text-muted-foreground">
                                    Confirming applies exactly this preview. The
                                    confirmation token expires at{' '}
                                    {data.confirmTokenExpiresAt ?? '—'}.
                                </p>
                            )}
                        </>
                    )}
                </div>
            </DialogContent>
        </Dialog>
    )
}
