import { RouteLoading } from '@/components/states/route-loading'
import { copy } from '@/domains/secret-rotation/copy'

export default function Loading() {
    return <RouteLoading label={copy.page.loadingLabel} />
}
