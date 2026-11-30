import { SkeletonCard } from '@deployer/ui/dashboard'

/** The provider layout above already shows the header and tabs, so only the cards load here. */
export default function Loading() {
    return (
        <div role="status" aria-live="polite" className="space-y-4">
            <span className="sr-only">Loading the tunnels</span>
            <SkeletonCard lines={4} />
            <SkeletonCard lines={4} />
        </div>
    )
}
