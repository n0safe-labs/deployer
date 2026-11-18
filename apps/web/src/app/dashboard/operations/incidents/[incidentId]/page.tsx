import { PageFrame } from '@/components/dashboard'
import { orpc } from '@/lib/orpc'
import { page } from '@/lib/server/loader'
import { prefetch } from '@/lib/server/query'
import { AuthDashboardOperationsIncidentsIncidentId } from '@/routes'

import { decodeIncidentId } from './_utils/strip'
import { IncidentStripView } from './incident-strip-view'

/**
 * One incident, as the record.
 *
 * The read is the BFF's join (`bff.incident.get`): campaign rows, the service's
 * runs and rollbacks, the audit notes and the last recovery verdict. It is
 * prefetched with the same input and key the client hook builds, so the first
 * paint is the strip rather than a skeleton.
 *
 * The route tree has no list page: the incident *list* is the inbox filtered
 * (`REWORK §4.1`), and this path is the object that must be linkable and survive
 * a shift.
 */
export default AuthDashboardOperationsIncidentsIncidentId.Route(
    page<typeof AuthDashboardOperationsIncidentsIncidentId.$Infer.Props>(
        {
            cache: { staleTime: 10_000, gcTime: 5 * 60_000 },
            fallback: (
                <PageFrame
                    template="detail"
                    eyebrow="Operations"
                    title="Incident"
                    shape="detail"
                />
            ),
            loader: async ({ queryClient, props }) => {
                await prefetch(
                    queryClient,
                    orpc.incident.get.queryOptions({
                        input: {
                            params: {
                                incidentId: decodeIncidentId(
                                    props.params.incidentId
                                ),
                            },
                        },
                    })
                )
            },
        },
        () => <IncidentStripView />
    )
)
