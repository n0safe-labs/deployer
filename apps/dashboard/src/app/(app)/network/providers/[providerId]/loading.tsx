import { SkeletonCard, Stack } from '@deployer/ui/dashboard'

/** Under the account's header and tabs, which the layout already draws: only the body is a skeleton. */
export default function Loading() {
    return (
        <div role="status" aria-live="polite">
            <span className="sr-only">Loading the provider account</span>
            <Stack gap={4}>
                <SkeletonCard lines={3} />
                <SkeletonCard lines={3} />
            </Stack>
        </div>
    )
}
