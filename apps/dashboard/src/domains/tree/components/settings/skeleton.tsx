import { Skeleton } from '@deployer/ui/dashboard'

/** The search box and pill, the page list and a page of setting lines, as grey shapes. */
export function SettingsEditorSkeleton() {
    return (
        <div aria-busy="true" className="space-y-4">
            <div className="flex flex-wrap items-center gap-2">
                <Skeleton className="h-9 w-full max-w-md" />
                <Skeleton className="h-8 w-36 rounded-full" />
            </div>
            <div className="grid gap-6 lg:grid-cols-[14rem_minmax(0,1fr)]">
                <div className="hidden space-y-1 lg:block">
                    {Array.from({ length: 6 }, (_, i) => (
                        <Skeleton key={i} className="h-9 w-full" />
                    ))}
                </div>
                <Skeleton className="h-9 w-full lg:hidden" />
                <div className="space-y-3">
                    <Skeleton className="h-6 w-48" />
                    <div className="border-border divide-border divide-y rounded-lg border">
                        {Array.from({ length: 5 }, (_, i) => (
                            <div
                                key={i}
                                className="border-l-2 border-l-transparent px-4 py-3"
                            >
                                <div className="grid gap-2 sm:min-h-[3.75rem] sm:grid-cols-[minmax(0,1fr)_auto] sm:items-center">
                                    <div className="space-y-1.5">
                                        <Skeleton className="w-40" />
                                        <Skeleton className="h-3 w-64 max-w-full" />
                                        <Skeleton className="h-3 w-24" />
                                    </div>
                                    <div className="flex items-center gap-2">
                                        <Skeleton className="h-8 w-36" />
                                        <Skeleton className="size-8" />
                                    </div>
                                </div>
                            </div>
                        ))}
                    </div>
                </div>
            </div>
        </div>
    )
}
