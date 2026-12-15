import { RouteLoading } from '@/components/states/route-loading'

import { copy } from '@/domains/runbooks/copy'

export default function Loading() {
    return <RouteLoading variant="list" label={copy.routes.loadingCatalogue} />
}
