'use client'

import { Check, CircleDashed, KeyRound, RefreshCw, TriangleAlert } from 'lucide-react'
import { useState } from 'react'
import { toast } from 'sonner'

import { Badge } from '@n0safe-labs/ui/components/shadcn/badge'
import { Button } from '@n0safe-labs/ui/components/shadcn/button'
import {
    Dialog,
    DialogContent,
    DialogDescription,
    DialogFooter,
    DialogHeader,
    DialogTitle,
} from '@n0safe-labs/ui/components/shadcn/dialog'

import { Time } from '@/components/dashboard/relative-time'
import { useNow } from '@/components/dashboard/use-now'
import { useCreateMeshJoinToken } from '@/domains/mesh/hooks'
import { useCan } from '@/lib/access/permissions'
import {
    getErrorMessage,
    isDefinedORPCError,
} from '@/lib/orpc/typed-errors'

import { CopyButton } from '../../network/_components/copy-button'

import { JoinTokensList } from './join-tokens-list'

const GRANT_TTL_MS = 15 * 60 * 1000

export interface AddNodePanelProps {
    /** Mesh member ids as this console sees them when the panel opens. */
    meshNodeIds: readonly string[]
    /** Swarm node ids and engine state, for the "swarm joined" / "ready" stages. */
    clusterNodes: readonly { nodeId: string; state: 'active' | 'down' }[]
}

interface IssuedGrant {
    token: string
    expiresAt: number
    origin: string
    meshBefore: readonly string[]
    swarmBefore: readonly string[]
}

/**
 * Add node — one single-use token, the command that opens the join flow on the
 * new machine, and the three stages the fleet can actually observe (mesh
 * admitted → swarm joined → ready).
 *
 * There is no QR block: encoding the token into a QR needs an encoder, and
 * sending a swarm credential to a third-party renderer would leak it. The token
 * is copied instead.
 */
export function AddNodePanel({ meshNodeIds, clusterNodes }: AddNodePanelProps) {
    const canManage = useCan('cluster:join-token:reveal')
    const issue = useCreateMeshJoinToken()
    const [grant, setGrant] = useState<IssuedGrant | null>(null)
    const now = useNow(1000)

    const create = async () => {
        try {
            const data = await issue.mutateAsync({ ttlMs: GRANT_TTL_MS })
            setGrant({
                token: data.token,
                expiresAt: data.expiresAt,
                origin: window.location.origin,
                meshBefore: meshNodeIds,
                swarmBefore: clusterNodes.map((node) => node.nodeId),
            })
        } catch (error) {
            toast.error('Could not issue a join token', {
                description: isDefinedORPCError(error)
                    ? getErrorMessage(error)
                    : error instanceof Error
                      ? error.message
                      : 'The mesh agent did not answer.',
            })
        }
    }

    if (!canManage) {
        return (
            <div className="text-muted-foreground flex items-start gap-2 rounded-md border p-3 text-sm">
                <TriangleAlert className="mt-0.5 size-4 shrink-0" />
                Read-only: issuing a join token needs the platform
                administrator capability.
            </div>
        )
    }

    if (grant === null) {
        return (
            <div className="space-y-3 py-2">
                <p className="text-muted-foreground text-sm">
                    Issue a token, then run the join command on the new machine
                    and paste the token when the setup flow asks for it.
                </p>
                <Button
                    type="button"
                    disabled={issue.isPending}
                    onClick={() => {
                        void create()
                    }}
                >
                    {issue.isPending ? 'Issuing…' : 'Issue join token'}
                </Button>
                <TokenLedger />
            </div>
        )
    }

    const newMeshNode = meshNodeIds.find((id) => !grant.meshBefore.includes(id))
    const newSwarmNode = clusterNodes.find(
        (node) => !grant.swarmBefore.includes(node.nodeId)
    )
    const ready = newSwarmNode?.state === 'active'

    const stages = [
        {
            id: 'grant',
            label: 'Grant issued',
            detail: 'Single use; this token expires',
            expiresAt: grant.expiresAt,
            done: now === 0 || grant.expiresAt > now,
        },
        {
            id: 'mesh',
            label: 'Mesh admitted',
            detail:
                newMeshNode === undefined
                    ? 'Waiting for a new WireGuard member to appear.'
                    : `New member ${newMeshNode.slice(0, 12)} is in the mesh roster.`,
            expiresAt: null,
            done: newMeshNode !== undefined,
        },
        {
            id: 'swarm',
            label: 'Swarm joined',
            detail:
                newSwarmNode === undefined
                    ? 'Waiting for the engine to join the Swarm.'
                    : `Swarm node ${newSwarmNode.nodeId.slice(0, 12)} registered.`,
            expiresAt: null,
            done: newSwarmNode !== undefined,
        },
        {
            id: 'ready',
            label: 'Ready',
            detail: ready
                ? 'The node is active and can take tasks.'
                : 'Waiting for the engine state to become active.',
            expiresAt: null,
            done: ready,
        },
    ]

    return (
        <div className="space-y-4 py-2">
            <div className="space-y-1.5">
                <p className="text-sm font-medium">
                    1. Run this on the new machine
                </p>
                <div className="bg-muted flex items-start gap-2 rounded p-2">
                    <code className="flex-1 font-mono text-xs break-all">
                        deployer join {grant.origin}
                    </code>
                    <CopyButton
                        value={`deployer join ${grant.origin}`}
                        label="Copy join command"
                    />
                </div>
                <p className="text-muted-foreground text-xs">
                    The CLI opens the setup flow. Paste the token below when it
                    asks; nothing else is typed on the new node.
                </p>
            </div>

            <div className="space-y-1.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                    <p className="text-sm font-medium">2. Paste this token</p>
                    <Badge variant="secondary" className="tabular-nums">
                        expires{' '}
                        <Time iso={new Date(grant.expiresAt).toISOString()} />
                    </Badge>
                </div>
                <div className="bg-muted flex items-start gap-2 rounded p-2">
                    <code className="flex-1 font-mono text-xs break-all">
                        {grant.token}
                    </code>
                    <CopyButton value={grant.token} label="Copy join token" />
                </div>
                <p className="text-muted-foreground text-xs">
                    Single use. If it leaks, revoke it from the token list below
                    before it expires.
                </p>
            </div>

            <div className="space-y-2 rounded-md border p-3">
                <p className="text-sm font-medium">3. Watch it join</p>
                <ul className="space-y-2">
                    {stages.map((stage) => (
                        <li
                            key={stage.id}
                            className="flex items-start gap-2 text-sm"
                        >
                            {stage.done ? (
                                <Check className="text-status-live mt-0.5 size-4 shrink-0" />
                            ) : (
                                <CircleDashed className="text-muted-foreground mt-0.5 size-4 shrink-0" />
                            )}
                            <span>
                                <span className="font-medium">
                                    {stage.label}
                                </span>
                                <span className="text-muted-foreground">
                                    {' '}
                                    — {stage.detail}
                                    {stage.expiresAt === null ? null : (
                                        <>
                                            {' '}
                                            <Time
                                                iso={new Date(
                                                    stage.expiresAt
                                                ).toISOString()}
                                            />
                                        </>
                                    )}
                                </span>
                            </span>
                        </li>
                    ))}
                </ul>
                <p className="text-muted-foreground text-xs">
                    Nothing after two minutes usually means UDP 51820 is blocked,
                    the clock is skewed, or Docker is older than 24.
                </p>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2">
                <TokenLedger />
                <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    disabled={issue.isPending}
                    onClick={() => {
                        void create()
                    }}
                >
                    <RefreshCw className="size-3.5" />
                    {issue.isPending ? 'Issuing…' : 'New token'}
                </Button>
            </div>
        </div>
    )
}

/** The ledger lives in the API process that issued the token; say so. */
function TokenLedger() {
    return (
        <div className="w-full space-y-2 border-t pt-3">
            <p className="text-sm font-medium">
                Join tokens issued by this process
            </p>
            <p className="text-muted-foreground text-xs">
                The list lives in the API process that issued the token. After a
                restart the token is still governed by the agent&apos;s expiry,
                but it can no longer be listed or revoked here.
            </p>
            <JoinTokensList />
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
        <Dialog
            open
            onOpenChange={(next) => {
                if (!next) onClose()
            }}
        >
            <DialogContent className="sm:max-w-2xl">
                <DialogHeader>
                    <DialogTitle className="flex items-center gap-2">
                        <KeyRound className="size-5" /> Add a node
                    </DialogTitle>
                    <DialogDescription>
                        A fresh machine needs only this token. It carries the
                        swarm&apos;s credential, is shown once and expires after
                        15 minutes.
                    </DialogDescription>
                </DialogHeader>
                <AddNodePanel
                    meshNodeIds={meshNodeIds}
                    clusterNodes={clusterNodes}
                />
                <DialogFooter>
                    <Button type="button" variant="outline" onClick={onClose}>
                        Close
                    </Button>
                </DialogFooter>
            </DialogContent>
        </Dialog>
    )
}
