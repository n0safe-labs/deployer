import {
    PageFrame,
    Skeleton,
    SkeletonCard,
    SkeletonRows,
} from '@deployer/ui/dashboard'

/**
 * What a service page looks like while it loads: a path, a title with its actions, the tab strip,
 * a status card and a list. Same heights as the real thing, so nothing jumps when data lands.
 */
export function ServiceSkeleton({ rows = 3 }: { rows?: number }) {
    return (
        <PageFrame>
            <div aria-busy="true" className="space-y-3">
                <span role="status" className="sr-only">
                    Loading the service
                </span>
                <Skeleton className="h-4 w-56" />
                <div className="flex flex-wrap items-end justify-between gap-3">
                    <div className="space-y-2">
                        <Skeleton className="h-8 w-48" />
                        <Skeleton className="h-4 w-32" />
                    </div>
                    <div className="flex gap-2">
                        <Skeleton className="h-9 w-20" />
                        <Skeleton className="h-9 w-24" />
                    </div>
                </div>
            </div>
            <div aria-hidden className="border-border flex gap-3 border-b pb-3">
                {Array.from({ length: 5 }, (_, index) => (
                    <Skeleton key={index} className="h-4 w-16" />
                ))}
            </div>
            <SkeletonCard lines={2} />
            <div className="border-border bg-card overflow-hidden rounded-lg border">
                <SkeletonRows rows={rows} />
            </div>
        </PageFrame>
    )
}
