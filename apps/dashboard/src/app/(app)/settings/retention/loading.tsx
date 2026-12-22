import { RouteLoading } from '@/components/states/route-loading'

import { copy } from '@/domains/retention/copy'

export default function Loading() {
    return <RouteLoading variant="list" label={copy.page.loadingLabel} />
}
