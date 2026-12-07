import {
    PageFrame,
    Skeleton,
    SkeletonCard,
    SkeletonRows,
} from '@deployer/ui/dashboard'

/**
 * What a route shows while its page loads: a skeleton with the shape of the page that follows
 * (a header, then panels), so nothing jumps when data lands. Used by every `loading.tsx`.
 *
 * - `list`: a header and a table-like panel (most pages).
 * - `detail`: a header, a facts card and a list panel (one project, one release, one node).
 * - `form`: a narrow header and a few fields (settings pages).
 */
export function RouteLoading({
    variant = 'list',
    label = 'Loading the page',
}: {
    variant?: 'list' | 'detail' | 'form'
    /** What assistive technology announces. */
    label?: string
}) {
    return (
        <PageFrame width={variant === 'form' ? 'narrow' : 'default'}>
            <div role="status" aria-live="polite" className="contents">
                <span className="sr-only">{label}</span>
                <div aria-busy="true" className="space-y-2">
                    <Skeleton className="h-7 w-48" />
                    <Skeleton className="w-80 max-w-full" />
                </div>
                {variant === 'list' ? (
                    <div
                        aria-busy="true"
                        className="border-border bg-card overflow-hidden rounded-lg border"
                    >
                        <div className="border-border flex items-center gap-3 border-b px-4 py-3">
                            <Skeleton className="h-9 w-56 max-w-full" />
                            <Skeleton className="ml-auto h-9 w-24" />
                        </div>
                        <SkeletonRows rows={6} />
                    </div>
                ) : null}
                {variant === 'detail' ? (
                    <>
                        <SkeletonCard lines={4} />
                        <div
                            aria-busy="true"
                            className="border-border bg-card overflow-hidden rounded-lg border"
                        >
                            <SkeletonRows rows={4} />
                        </div>
                    </>
                ) : null}
                {variant === 'form' ? (
                    <div
                        aria-busy="true"
                        className="border-border bg-card space-y-5 rounded-lg border p-4"
                    >
                        <Skeleton className="h-5 w-1/4" />
                        {Array.from({ length: 3 }, (_, index) => (
                            <div key={index} className="space-y-2">
                                <Skeleton className="w-32" />
                                <Skeleton className="h-9 w-full" />
                            </div>
                        ))}
                    </div>
                ) : null}
            </div>
        </PageFrame>
    )
}
