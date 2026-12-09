import { SkeletonRows } from '@deployer/ui/dashboard'

/**
 * The layout already owns the header and tabs, so the segment fallback paints only the list it
 * replaces. A second header skeleton under the real one would be two headers.
 */
export default function Loading() {
    return (
        <div
            aria-busy="true"
            aria-label="Loading organizations"
            className="border-border bg-card overflow-hidden rounded-lg border"
        >
            <SkeletonRows rows={6} />
        </div>
    )
}
