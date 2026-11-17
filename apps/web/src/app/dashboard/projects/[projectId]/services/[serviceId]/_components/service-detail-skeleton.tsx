import { Skeleton } from '@n0safe-labs/ui/components/shadcn/skeleton'

/**
 * ServiceDetailSkeleton — service-shell-shaped loading state.
 * Mirrors the real layout: breadcrumb + identity header, section nav,
 * content area. Used as the Suspense fallback (URL data streaming) in the
 * server layout, so it must be a server component (no hooks, no client
 * directives).
 */
export function ServiceDetailSkeleton() {
    return (
        <div className="space-y-6">
            <div className="flex items-center gap-4">
                <Skeleton className="size-9 rounded-lg" />
                <div className="space-y-2">
                    <Skeleton className="h-6 w-56" />
                    <Skeleton className="h-4 w-40" />
                </div>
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
        <div className="space-y-6">
            <Skeleton className="h-96 w-full rounded-xl" />
        </div>
    )
}
