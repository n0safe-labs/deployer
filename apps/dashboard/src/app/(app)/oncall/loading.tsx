import { RouteLoading } from '@/components/states/route-loading'

import { compactCopy } from '@/domains/on-call/copy'

export default function Loading() {
    return (
        <RouteLoading variant="detail" label={compactCopy.page.loadingLabel} />
    )
}
