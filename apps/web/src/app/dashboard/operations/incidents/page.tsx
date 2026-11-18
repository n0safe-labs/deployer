import { permanentRedirect } from 'next/navigation'

import { AuthDashboardOperations } from '@/routes'

/**
 * There is no incident list route (`REWORK §4.1`): one queue, one seen
 * watermark. The list is the inbox with the incident filter, so the guessed
 * path redirects there instead of 404ing — the breadcrumb for an incident lands
 * on the queue.
 *
 * The `?type=incident` filter is NOT set yet: `attentionKindSchema` has no
 * `incident` member, so the inbox route's typed search would reject it and the
 * user would get the all-kinds queue anyway. Add the value here when the kind
 * lands upstream.
 */
export default function IncidentsIndex(): never {
    permanentRedirect(AuthDashboardOperations())
}
