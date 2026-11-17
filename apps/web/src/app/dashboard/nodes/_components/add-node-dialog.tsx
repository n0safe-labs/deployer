'use client'

import {
    CheckCircle2,
    CircleDashed,
    Copy,
    KeyRound,
    QrCode,
    RefreshCw,
    TriangleAlert,
} from 'lucide-react'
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

import { useNow } from '@/components/dashboard/use-now'
import { useCreateMeshJoinToken } from '@/domains/mesh/hooks'
import { useIsPlatformAdmin } from '@/lib/access/platform-role'
import {
    getErrorMessage,
    isDefinedORPCError,
} from '@/lib/orpc/typed-errors'

import { JoinTokensList } from './join-tokens-list'

const GRANT_TTL_MS = 15 * 60 * 1000

export interface AddNodeDialogProps {
    open: boolean
    onClose: () => void
    /** Mesh member ids as this console sees them when the dialog opens. */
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

function formatRemaining(ms: number): string {
    if (ms <= 0) return 'expired'
    const total = Math.floor(ms / 1000)
    const minutes = Math.floor(total / 60)
    const seconds = total % 60
    return `${String(minutes)}:${String(seconds).padStart(2, '0')}`
}

/**
 * "Add node": one single-use token, the command that opens the join flow on the
 * new machine, and the three stages the fleet can actually observe (mesh
 * admitted → swarm joined → ready).
 *
 * QR is NOT rendered: encoding the token into a QR needs a QR encoder, and
 * sending a swarm credential to a third-party renderer would leak it. The token
 * is shown for copying instead; the gap is named in the dialog.
 */
export function AddNodeDialog({
    open,
    onClose,
    meshNodeIds,
    clusterNodes,
}: AddNodeDialogProps) {
    if (!open) return null
    return (
        <AddNodeDialogBody
            onClose={onClose}
            meshNodeIds={meshNodeIds}
            clusterNodes={clusterNodes}
        />
    )
}

function AddNodeDialogBody({
    onClose,
    meshNodeIds,
    clusterNodes,
}: Omit<AddNodeDialogProps, 'open'>) {
    const canManage = useIsPlatformAdmin()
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

    const copy = async (value: string, label: string) => {
        await navigator.clipboard.writeText(value)
        toast.success(`${label} copied`)
    }

    const newMeshNode =
        grant === null
            ? undefined
            : meshNodeIds.find((id) => !grant.meshBefore.includes(id))
    const newSwarmNode =
        grant === null
            ? undefined
            : clusterNodes.find((node) => !grant.swarmBefore.includes(node.nodeId))
    const ready = newSwarmNode?.state === 'active'
    const remaining = grant === null ? 0 : grant.expiresAt - now
    const expired = grant !== null && now > 0 && remaining <= 0

    const stages = [
        {
            id: 'grant',
            label: 'Grant issued',
            detail:
                grant === null
                    ? 'Nothing issued yet.'
                    : expired
                      ? 'This token has expired. Issue a new one.'
                      : `Single use, expires in ${formatRemaining(remaining)}.`,
            done: grant !== null && !expired,
        },
        {
            id: 'mesh',
            label: 'Mesh admitted',
            detail:
                newMeshNode === undefined
                    ? 'Waiting for a new WireGuard member to appear.'
                    : `New member ${newMeshNode.slice(0, 12)} is in the mesh roster.`,
            done: newMeshNode !== undefined,
        },
        {
            id: 'swarm',
            label: 'Swarm joined',
            detail:
                newSwarmNode === undefined
                    ? 'Waiting for the engine to join the Swarm.'
                    : `Swarm node ${newSwarmNode.nodeId.slice(0, 12)} registered.`,
            done: newSwarmNode !== undefined,
        },
        {
            id: 'ready',
            label: 'Ready',
            detail: ready
                ? 'The node is active and can take tasks.'
                : 'Waiting for the engine state to become active.',
            done: ready,
        },
    ]

    return (
        <Dialog
            open
            onOpenChange={(open) => {
                if (!open) onClose()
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

                {!canManage ? (
                    <div className="text-muted-foreground flex items-start gap-2 rounded-md border p-3 text-sm">
                        <TriangleAlert className="mt-0.5 size-4 shrink-0" />
                        Read-only: issuing a join token is a platform
                        administrator action.
                    </div>
                ) : grant === null ? (
                    <div className="space-y-3 py-2">
                        <p className="text-muted-foreground text-sm">
                            Issue a token, then run the join command on the new
                            machine and paste the token when the setup flow asks
                            for it.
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
                    </div>
                ) : (
                    <div className="space-y-4 py-2">
                        <div className="space-y-1.5">
                            <p className="text-sm font-medium">
                                1. Run this on the new machine
                            </p>
                            <div className="bg-muted flex items-start gap-2 rounded p-2">
                                <code className="flex-1 font-mono text-xs break-all">
                                    deployer join {grant.origin}
                                </code>
                                <Button
                                    type="button"
                                    size="icon-sm"
                                    variant="ghost"
                                    aria-label="Copy join command"
                                    onClick={() =>
                                        void copy(
                                            `deployer join ${grant.origin}`,
                                            'Join command'
                                        )
                                    }
                                >
                                    <Copy className="size-4" />
                                </Button>
                            </div>
                            <p className="text-muted-foreground text-xs">
                                The CLI opens the setup flow. Paste the token
                                below when it asks; nothing else is typed on the
                                new node.
                            </p>
                        </div>

                        <div className="space-y-1.5">
                            <div className="flex flex-wrap items-center justify-between gap-2">
                                <p className="text-sm font-medium">
                                    2. Paste this token
                                </p>
                                <Badge
                                    variant={expired ? 'destructive' : 'secondary'}
                                    className="tabular-nums"
                                >
                                    {now === 0
                                        ? 'expires soon'
                                        : expired
                                          ? 'expired'
                                          : `expires in ${formatRemaining(remaining)}`}
                                </Badge>
                            </div>
                            <div className="bg-muted flex items-start gap-2 rounded p-2">
                                <code className="flex-1 font-mono text-xs break-all">
                                    {grant.token}
                                </code>
                                <Button
                                    type="button"
                                    size="icon-sm"
                                    variant="ghost"
                                    aria-label="Copy join token"
                                    onClick={() =>
                                        void copy(grant.token, 'Join token')
                                    }
                                >
                                    <Copy className="size-4" />
                                </Button>
                            </div>
                            <p className="text-muted-foreground text-xs">
                                Single use. If it leaks, revoke it from Join
                                tokens below before the countdown ends.
                            </p>
                        </div>

                        <div className="space-y-1.5">
                            <p className="flex items-center gap-1.5 text-sm font-medium">
                                <QrCode className="size-4" /> QR
                            </p>
                            <p className="text-muted-foreground text-xs">
                                Not rendered: no QR encoder is bundled, and
                                sending the token to a third-party generator
                                would leak the swarm credential. Copy the token
                                instead.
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
                                            <CheckCircle2 className="mt-0.5 size-4 shrink-0 text-emerald-500" />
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
                                            </span>
                                        </span>
                                    </li>
                                ))}
                            </ul>
                            <p className="text-muted-foreground text-xs">
                                Nothing after two minutes usually means UDP 51820
                                is blocked, the clock is skewed, or Docker is
                                older than 24.
                            </p>
                        </div>
                    </div>
                )}

                {canManage ? (
                    <div className="space-y-2 border-t pt-3">
                        <p className="text-sm font-medium">
                            Join tokens issued by this process
                        </p>
                        <p className="text-muted-foreground text-xs">
                            The list lives in the API process that issued the
                            token. After a restart the token is still governed by
                            the agent&apos;s expiry, but it can no longer be
                            listed or revoked here.
                        </p>
                        <JoinTokensList />
                    </div>
                ) : null}

                <DialogFooter>
                    <Button type="button" variant="outline" onClick={onClose}>
                        Close
                    </Button>
                    {canManage && grant !== null ? (
                        <Button
                            type="button"
                            variant="outline"
                            disabled={issue.isPending}
                            onClick={() => {
                                void create()
                            }}
                        >
                            <RefreshCw className="size-4" />
                            {issue.isPending ? 'Issuing…' : 'New token'}
                        </Button>
                    ) : null}
                </DialogFooter>
            </DialogContent>
        </Dialog>
    )
}
