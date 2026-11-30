import { SkeletonRows } from '@deployer/ui/dashboard'

/** The domains list's shape while the page loads. The provider layout supplies the header and tabs. */
export default function Loading() {
    return (
        <div role="status" aria-live="polite" aria-busy="true">
            <span className="sr-only">Loading the domains</span>
            <div className="border-border bg-card overflow-hidden rounded-lg border">
                <SkeletonRows rows={5} />
            </div>
        </div>
    )
}
