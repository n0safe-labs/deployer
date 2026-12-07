'use client'

import { InlineAlert, ReadError, SkeletonRows } from '@deployer/ui/dashboard'

import type { ReactNode } from 'react'

/**
 * One block of a screen that reads a source which can fail or refuse.
 *
 * It answers the four ways a block can not be drawn, in this order: still loading (a skeleton),
 * the read failed (an error with a retry: not the same as empty), the caller may not read it (a
 * note that says so, which is not an error), else the content. A refused block is never drawn as
 * empty, and a failed one never as healthy.
 */
export function SourceGate({
    what,
    pending,
    failed,
    denied,
    onRetry,
    children,
}: {
    /** Lowercase, as the sentence needs it: "the managed web app". */
    what: string
    pending: boolean
    failed: boolean
    denied: boolean
    onRetry: () => void
    children: ReactNode
}) {
    if (pending) {
        return (
            <div className="px-4 py-3">
                <SkeletonRows rows={3} />
            </div>
        )
    }
    if (failed) return <ReadError what={what} onRetry={onRetry} />
    if (denied) {
        return (
            <div className="p-4">
                <InlineAlert title="Not available to your role">
                    Your role cannot read {what}. Ask someone who administers
                    the platform if you need it.
                </InlineAlert>
            </div>
        )
    }
    return <>{children}</>
}
