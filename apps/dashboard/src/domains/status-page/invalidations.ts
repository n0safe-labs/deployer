import { defineInvalidations } from '@/lib/query/invalidation/invalidation'
import { orpc } from '@/lib/orpc'

import { statusPageEndpoints } from './endpoints'

/**
 * Writes that move the operator status-page reads scope.
 *
 * `validate`, `invalidate` (the publish visibility step), `subscribe`,
 * `confirmSubscription` and `unsubscribe` deliberately have NO entry: they never
 * invalidated anything (the slug check and the publish step run inside an
 * already-reported flow, and the subscriptions are public/no-token reads).
 */
export const statusPageInvalidations = defineInvalidations(
    statusPageEndpoints,
    {
        refreshChecks: () => [orpc.statusPage.key()],
        setCheck: () => [orpc.statusPage.key()],
        incidentCreate: () => [orpc.statusPage.key()],
        incidentUpdateCreate: () => [orpc.statusPage.key()],
    }
)
