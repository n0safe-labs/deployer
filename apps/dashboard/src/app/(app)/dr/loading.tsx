import { RouteLoading } from '@/components/states/route-loading'
import { copy } from '@/domains/dr/copy'

export default function Loading() {
    return <RouteLoading variant="list" label={copy.page.loadingLabel} />
}
