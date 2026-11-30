'use client'

import type { IngressState } from '@deployer/fleet-contracts/modules/reachability/index'

import { DeferredLoading } from '@/components/dashboard/DeferredLoading'
import { PageErrorState } from '@/components/dashboard/PageStates'
import { useIngress } from '@/domains/reachability/hooks'
import { failureCopy, isRecoverable } from '@/lib/orpc/failure'

import type { ReactNode } from 'react'

/**
 * Every Network page reads the same `getIngress` snapshot; this renders its
 * loading and error states once. The loading body is the register's shape (a
 * short list of rows, not a card grid), so the page does not jump on first paint.
 */
export function WithIngress({
    children,
}: {
    children: (ingress: IngressState, refetch: () => void) => ReactNode
}) {
    const { data, isLoading, error, refetch } = useIngress()
    if (isLoading) return <DeferredLoading busy shape="detail" rows={2} />
    if (error !== null || data === undefined) {
        const copy = failureCopy(error, 'the network state')
        const title =
            copy.title === 'Failed to load'
                ? 'Could not read the network state'
                : copy.title
        return (
            <PageErrorState
                title={title}
                message={copy.message}
                retryLabel={copy.actionLabel}
                onRetry={
                    isRecoverable(copy.action) ? () => void refetch() : undefined
                }
            />
        )
    }
    return (
        <>
            {children(data, () => {
                void refetch()
            })}
        </>
    )
}
