import { SkeletonRows } from '@deployer/ui/dashboard'

export default function Loading() {
    return (
        <div
            aria-busy="true"
            aria-label="Loading organization settings"
            className="border-border bg-card overflow-hidden rounded-lg border"
        >
            <SkeletonRows rows={4} />
        </div>
    )
}
