'use client'

import { KeyRound } from 'lucide-react'
import { useState } from 'react'
import { toast } from 'sonner'

import { Badge } from '@n0safe-labs/ui/components/shadcn/badge'
import { Button } from '@n0safe-labs/ui/components/shadcn/button'

import { ExpiryBadge } from '@/components/dashboard/expiry-badge'
import { DecisionDialog } from '@/components/forms'
import {
    useMeshJoinTokens,
    useRevokeMeshJoinToken,
} from '@/domains/mesh/hooks'

const STATUS_VARIANT = {
    active: 'secondary',
    expired: 'outline',
    revoked: 'destructive',
} as const

/**
 * The join tokens this process issued, and the only way to revoke one before it
 * expires. Values are never listed again: only the id, so a leaked screen does
 * not hand over a swarm credential.
 */
export function JoinTokensList() {
    const tokens = useMeshJoinTokens()
    const revoke = useRevokeMeshJoinToken()
    const [revokeTarget, setRevokeTarget] = useState<{
        id: string
        short: string
    } | null>(null)

    const items = tokens.data?.items ?? []

    const onRevoke = async (id: string) => {
        const result = await revoke.mutateAsync({ params: { id } })
        if (!result.revoked) {
            throw new Error('That token is not one this node issued')
        }
        toast.success('Join token revoked', {
            description: 'The node refuses it from now on.',
        })
    }

    if (tokens.isPending) {
        return (
            <p
                className="text-muted-foreground text-sm"
                aria-busy="true"
            >
                Reading tokens…
            </p>
        )
    }
    if (tokens.isError) {
        return (
            <p role="alert" className="text-destructive text-sm">
                Could not read the join tokens. The API did not answer.{' '}
                <Button
                    variant="link"
                    size="sm"
                    className="h-auto p-0"
                    onClick={() => void tokens.refetch()}
                >
                    Retry
                </Button>
            </p>
        )
    }
    if (items.length === 0) {
        return (
            <p className="text-muted-foreground text-sm">
                No join token has been issued by this process yet. Tokens appear
                here until they expire.
            </p>
        )
    }

    const activeCount = items.filter((item) => item.status === 'active').length

    return (
        <div className="space-y-1.5">
            <p className="text-muted-foreground text-xs">
                {activeCount} active · {items.length} total. Values are never
                listed again; revoke by id before the countdown ends.
            </p>
            <ul className="divide-y rounded-md border" aria-label="Join tokens">
                {items.map((item) => {
                    return (
                        <li
                            key={item.id}
                            className="flex flex-wrap items-center justify-between gap-2 p-2.5 text-sm"
                        >
                            <span className="flex items-center gap-2">
                                <KeyRound aria-hidden className="text-muted-foreground size-4" />
                                <span className="font-mono text-xs">
                                    {item.id.slice(0, 8)}
                                </span>
                                <Badge variant={STATUS_VARIANT[item.status]}>
                                    {item.status !== 'active' ? (
                                        item.status
                                    ) : (
                                        <ExpiryBadge at={item.expiresAt} />
                                    )}
                                </Badge>
                            </span>
                            {item.status === 'active' ? (
                                <Button
                                    type="button"
                                    size="sm"
                                    variant="ghost"
                                    aria-label={`Revoke join token ${item.id.slice(0, 8)}`}
                                    disabled={revoke.isPending}
                                    title={
                                        revoke.isPending
                                            ? 'Revoking…'
                                            : 'The node refuses this token from now on.'
                                    }
                                    onClick={() => {
                                        setRevokeTarget({
                                            id: item.id,
                                            short: item.id.slice(0, 8),
                                        })
                                    }}
                                >
                                    Revoke
                                </Button>
                            ) : null}
                        </li>
                    )
                })}
            </ul>
            <DecisionDialog
                open={revokeTarget !== null}
                level="consequence"
                title="Revoke this join token?"
                objectName={revokeTarget?.short ?? ''}
                confirmLabel="Revoke token"
                consequence="the node refuses it from now on. A node that has not joined with it yet cannot use it, and a lost token cannot be shown again."
                pending={revoke.isPending}
                onOpenChange={(open) => {
                    if (!open) setRevokeTarget(null)
                }}
                onConfirm={async () => {
                    if (revokeTarget === null) return
                    await onRevoke(revokeTarget.id)
                    setRevokeTarget(null)
                }}
            />
        </div>
    )
}
