import { PageSkeleton } from '@/components/dashboard'

/** Analytics route boundary: the page's own cards load independently, so this shows the page shape once. */
export default function AnalyticsLoading() {
    return <PageSkeleton blocks={3} label="Loading analytics" className="p-1" />
}
