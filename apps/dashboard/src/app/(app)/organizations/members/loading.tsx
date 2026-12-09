import { SkeletonRows } from '@deployer/ui/dashboard'

export default function Loading() {
    return (
        <div
            aria-busy="true"
            aria-label="Loading members"
            className="border-border bg-card overflow-hidden rounded-lg border"
        >
            <SkeletonRows rows={6} />
        </div>
    )
}
