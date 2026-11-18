import { deploymentEndpoints } from '@/domains/deployment/endpoints'
import { serviceEndpoints } from '@/domains/service/endpoints'
import { page } from '@/lib/server/loader'
import { prefetchAll } from '@/lib/server/query'
import { AuthDashboardDeployments } from '@/routes'

import { ledgerListInput } from './_utils/ledger'
import { DeploymentsSkeleton, DeploymentsView } from './deployments-view'

/**
 * Deployments — the ledger's first page and the service-name lookup.
 *
 * The URL is the filter store, so the loader only knows the unfiltered default:
 * a scoped URL (`?project=`, `?status=`) is fetched by the client on mount with
 * the same `ledgerListInput` the view builds, which keeps one query-key
 * derivation instead of two.
 *
 * Service names are a label join over one page of the catalogue; a row whose
 * service is outside it still renders and still opens.
 *
 * Deployment runs are caller-scoped: per request, never server-cached.
 */
export default AuthDashboardDeployments.Route(
    page<typeof AuthDashboardDeployments.$Infer.Props>(
        {
            cache: { staleTime: 10_000, gcTime: 5 * 60_000 },
            fallback: <DeploymentsSkeleton />,
            loader: ({ queryClient }) => {
                void prefetchAll(queryClient, [
                    deploymentEndpoints.list.queryOptions({
                        input: ledgerListInput({
                            q: '',
                            status: '',
                            env: '',
                            project: '',
                            service: '',
                            node: '',
                            sort: '',
                            page: 1,
                        }),
                    }),
                    serviceEndpoints.crud.list.queryOptions({
                        input: { query: { limit: 100, offset: 0 } },
                    }),
                ])
            },
        },
        () => <DeploymentsView />
    )
)
