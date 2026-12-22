import { RouteLoading } from '@/components/states/route-loading'

import { CONNECTORS_COPY } from '@/domains/connectors/copy'

export default function Loading() {
    return <RouteLoading variant="list" label={CONNECTORS_COPY.loadingLabel} />
}
