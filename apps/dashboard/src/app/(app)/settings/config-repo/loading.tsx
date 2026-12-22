import { RouteLoading } from '@/components/states/route-loading'
import { CONFIG_REPO_COPY } from '@/domains/config-repo/models/config-repo-model'

export default function Loading() {
    return <RouteLoading label={CONFIG_REPO_COPY.loadingLabel} />
}
