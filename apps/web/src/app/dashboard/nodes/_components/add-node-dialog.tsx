'use client'

import { Button } from '@n0safe-labs/ui/components/shadcn/button'

import { FormSheet } from '@/components/forms'

export interface AddNodePanelProps {
    /** Mesh member ids as this console sees them when the panel opens. */
    meshNodeIds: readonly string[]
    /** Swarm node ids and engine state, for the "swarm joined" / "ready" stages. */
    clusterNodes: readonly { nodeId: string; state: 'active' | 'down' }[]
}

/**
 * Add node — the console does not mint enrolment tokens.
 *
 * Joining is owned by the setup host: the installer on the new machine asks for
 * this node's address and enrols the mesh agent with the token it issues there.
 * That keeps the credential out of the web session entirely. This panel states
 * the one real path and the evidence the fleet already shows.
 */
export function AddNodePanel({
    meshNodeIds,
    clusterNodes,
}: AddNodePanelProps) {
    const ready = clusterNodes.filter((node) => node.state === 'active').length
    return (
        <div className="flex flex-col gap-4">
            <div className="space-y-1">
                <p className="text-sm font-medium">1. Run the installer</p>
                <p className="text-muted-foreground text-sm">
                    On the new host, run this product&apos;s installer and choose
                    to join an existing fleet. It asks for this node&apos;s
                    address and enrols the mesh agent with a single-use token
                    issued on the setup host.
                </p>
            </div>

            <div className="space-y-1">
                <p className="text-sm font-medium">2. Watch it appear</p>
                <p className="text-muted-foreground text-sm">
                    {meshNodeIds.length === 0
                        ? 'No node has reported to this console yet.'
                        : `${String(meshNodeIds.length)} mesh node(s) report to this console, ${String(ready)} of ${String(clusterNodes.length)} swarm node(s) active.`}{' '}
                    The fleet list shows the node once its agent reports; the
                    capacity tab then carries its allocation.
                </p>
            </div>

            <p className="text-muted-foreground border-t pt-3 text-xs">
                Tokens are never listed here: they are issued and revoked on the
                setup host, so a leaked console session cannot mint a fleet
                credential.
            </p>
        </div>
    )
}

export function AddNodeDialog({
    open,
    onClose,
    meshNodeIds,
    clusterNodes,
}: AddNodePanelProps & { open: boolean; onClose: () => void }) {
    if (!open) return null
    return (
        <FormSheet
            open
            onOpenChange={(next) => {
                if (!next) onClose()
            }}
            title="Add a node"
            description="Joining is issued by the setup host; this panel states the path and what the fleet already sees."
            footer={
                <Button type="button" variant="outline" onClick={onClose}>
                    Close
                </Button>
            }
        >
            <AddNodePanel
                meshNodeIds={meshNodeIds}
                clusterNodes={clusterNodes}
            />
        </FormSheet>
    )
}
