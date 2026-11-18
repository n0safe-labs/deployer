'use client'

import type { IngressState } from '@deployer/fleet-contracts/modules/reachability/index'

import {
    PageErrorState,
    PageLoading,
} from '@/components/dashboard/PageStates'
import { useIngress } from '@/domains/reachability/hooks'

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
    if (isLoading) return <PageLoading shape="detail" rows={2} />
    if (error !== null || data === undefined) {
        return (
            <PageErrorState
                title="Could not read the network state"
                message={
                    error?.message ??
                    'The node did not answer. Check that the API is running, then retry.'
                }
                onRetry={() => void refetch()}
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
