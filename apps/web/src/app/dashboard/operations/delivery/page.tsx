import { PageFrame } from '@/components/dashboard'
import { notificationEndpoints } from '@/domains/notifications/endpoints'
import { page } from '@/lib/server/loader'
import { prefetch, prefetchInfinite } from '@/lib/server/query'
import { AuthDashboardOperationsDelivery } from '@/routes'

import { DELIVERY_FRAME_DESCRIPTION } from './_utils/delivery-copy'
import {
    DELIVERY_ATTEMPT_WINDOW,
    deliveryInfiniteOptions,
} from './_utils/delivery-query'
import { OperationsDeliveryView } from './delivery-view'

/**
 * Operations → Delivery.
 *
 * The channel list is the page: prefetch it with the same `{ input: {} }` the
 * view's `useNotificationChannels` uses, so the grid paints instead of a
 * skeleton. Session- and permission-scoped: `useCan('push:stats')` reads the
 * session `dashboard/layout.tsx` already hydrated.
 */
export default AuthDashboardOperationsDelivery.Route(
    page(
        {
            fallback: (
                <PageFrame
                    template="list"
                    eyebrow="Operations"
                    title="Delivery"
                    description={DELIVERY_FRAME_DESCRIPTION}
                    shape="cards"
                />
            ),
            loader: async ({ queryClient }) => {
                // The client owns the error: a failed prefetch must not fail the
                // render — the page's own error state shows it.
                await prefetch(
                    queryClient,
                    notificationEndpoints.list.queryOptions({ input: {} })
                )
                // The grid's "last attempt" and the ledger read the same first
                // page, under the same infinite key the view uses.
                await prefetchInfinite(
                    queryClient,
                    deliveryInfiniteOptions({ limit: DELIVERY_ATTEMPT_WINDOW })
                )
            },
        },
        (_props: typeof AuthDashboardOperationsDelivery.$Infer.Props) => (
            <OperationsDeliveryView />
        )
    )
)
