'use client'

import { KeyRound } from 'lucide-react'
import { toast } from 'sonner'

import { Badge } from '@n0safe-labs/ui/components/shadcn/badge'
import { Button } from '@n0safe-labs/ui/components/shadcn/button'

import { useNow } from '@/components/dashboard/use-now'
import {
    useMeshJoinTokens,
    useRevokeMeshJoinToken,
} from '@/domains/mesh/hooks'
import {
    getErrorMessage,
    isDefinedORPCError,
} from '@/lib/orpc/typed-errors'

function formatRemaining(ms: number): string {
    if (ms <= 0) return 'expired'
    const total = Math.floor(ms / 1000)
    const minutes = Math.floor(total / 60)
    const seconds = total % 60
    return `${String(minutes)}:${String(seconds).padStart(2, '0')}`
}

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
    const now = useNow(1000)

    const items = tokens.data?.items ?? []

    const onRevoke = (id: string) => {
        revoke.mutate(
            { params: { id } },
            {
                onSuccess: (result) => {
                    if (result.revoked) {
                        toast.success('Join token revoked', {
                            description: 'The agent refuses it from now on.',
                        })
                        return
                    }
                    toast.error('That token is not one this node issued')
                },
                onError: (error) => {
                    toast.error('Could not revoke the join token', {
                        description: isDefinedORPCError(error)
                            ? getErrorMessage(error)
                            : error instanceof Error
                              ? error.message
                              : 'The mesh agent did not answer.',
                    })
                },
            }
        )
    }

    if (tokens.isPending) {
        return (
            <p
                className="text-muted-foreground text-sm"
                role="status"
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
                    const remaining = item.expiresAt - now
                    return (
                        <li
                            key={item.id}
                            className="flex flex-wrap items-center justify-between gap-2 p-2.5 text-sm"
                        >
                            <span className="flex items-center gap-2">
                                <KeyRound className="text-muted-foreground size-3.5" />
                                <span className="font-mono text-xs">
                                    {item.id.slice(0, 8)}
                                </span>
                                <Badge variant={STATUS_VARIANT[item.status]}>
                                    {item.status !== 'active'
                                        ? item.status
                                        : now === 0
                                          ? 'active'
                                          : `expires in ${formatRemaining(remaining)}`}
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
                                            : 'The agent refuses this token from now on.'
                                    }
                                    onClick={() => {
                                        onRevoke(item.id)
                                    }}
                                >
                                    Revoke
                                </Button>
                            ) : null}
                        </li>
                    )
                })}
            </ul>
        </div>
    )
}
