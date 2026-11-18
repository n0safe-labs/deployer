import { Skeleton } from '@n0safe-labs/ui/components/shadcn/skeleton'

import { ContentReserve } from '@/components/dashboard/Skeletons'

/**
 * ServiceDetailSkeleton — the masthead's own shape, not a generic card.
 *
 * Eyebrow line, title line, one evidence line, one action cluster, the tab
 * strip, then the content block at `contentShape('detail')` height. No icon
 * box: the header has no room for one, which is what made the page shift 12 px
 * when the real header landed.
 */
export function ServiceDetailSkeleton() {
    return (
        <div className="space-y-6">
            <div className="mx-auto w-full max-w-[75rem] space-y-4 md:space-y-6">
                <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-3">
                    <div className="min-w-0 space-y-1.5">
                        <Skeleton className="h-3 w-16" />
                        <Skeleton className="h-7 w-56 max-w-full" />
                        <Skeleton className="h-4 w-[28rem] max-w-full" />
                    </div>
                    <div className="flex gap-2">
                        <Skeleton className="h-8 w-28" />
                        <Skeleton className="h-8 w-24" />
                    </div>
                </div>
                <Skeleton className="h-9 w-72 max-w-full" />
            </div>
            <ServiceDetailContentSkeleton />
        </div>
    )
}

/**
 * Body-only shape: the content area, no header or section-nav bones. The route
 * `loading.tsx` renders inside the layout's real header and section nav, so
 * painting either again would double them.
 */
export function ServiceDetailContentSkeleton() {
    return (
        <div className="mx-auto w-full max-w-[75rem]">
            <ContentReserve shape="detail" count={2} label="Loading service…" />
        </div>
    )
}
