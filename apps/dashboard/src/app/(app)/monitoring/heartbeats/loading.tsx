import { RouteLoading } from '@/components/states/route-loading'

import { heartbeatCopy } from '@/domains/monitoring/copy'

export default function Loading() {
    return <RouteLoading variant="list" label={heartbeatCopy.loadingLabel} />
}
