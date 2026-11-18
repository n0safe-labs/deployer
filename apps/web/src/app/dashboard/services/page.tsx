import { PageFrame } from '@/components/dashboard'
import { projectEndpoints } from '@/domains/project/endpoints'
import { serviceEndpoints } from '@/domains/service/endpoints'
import { page } from '@/lib/server/loader'
import { prefetchAll } from '@/lib/server/query'
import { AuthDashboardServices } from '@/routes'

import {
    PROJECT_OPTIONS_INPUT,
    defaultServicesListInput,
} from './_models/services-list'
import { ServicesView } from './services-view'

/**
 * Services list.
 *
 * One owner for both entry points: `/services` and the deleted
 * `/projects/[p]/services` (308 here with `?project=`). The frame paints before
 * a single row arrives, and the two reads the view opens with — one page of
 * services and the project filter's options — are prefetched with the exact
 * input its hooks use.
 *
 * The loader can only prefetch the unfiltered page (the validated props do not
 * carry the URL's filters), so a filtered first paint resolves client-side; the
 * default paint is the one that must not flash.
 */
export default AuthDashboardServices.Route(
    page(
        {
            fallback: (
                <PageFrame
                    template="list"
                    eyebrow="Workloads"
                    title="Services"
                    shape="table"
                />
            ),
            loader: async ({ queryClient }) => {
                // The client owns the error: a failed prefetch must not fail the
                // render — the table's own error state shows it.
                await prefetchAll(queryClient, [
                    serviceEndpoints.crud.list.queryOptions({
                        input: defaultServicesListInput(),
                    }),
                    projectEndpoints.list.queryOptions({
                        input: PROJECT_OPTIONS_INPUT,
                    }),
                ])
            },
        },
        (_props: typeof AuthDashboardServices.$Infer.Props) => <ServicesView />
    )
)
