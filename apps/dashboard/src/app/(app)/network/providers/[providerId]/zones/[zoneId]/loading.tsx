import { SkeletonCard, SkeletonRows } from '@deployer/ui/dashboard'

/** A facts card and a records table while the zone loads. The provider layout supplies the header and tabs. */
export default function Loading() {
    return (
        <div
            role="status"
            aria-live="polite"
            aria-busy="true"
            className="space-y-6"
        >
            <span className="sr-only">Loading the zone</span>
            <SkeletonCard lines={4} />
            <div className="border-border bg-card overflow-hidden rounded-lg border">
                <SkeletonRows rows={5} />
            </div>
        </div>
    )
}
