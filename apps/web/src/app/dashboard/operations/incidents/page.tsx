import { permanentRedirect } from 'next/navigation'

/**
 * There is no incident list route (`REWORK §4.1`): one queue, one seen
 * watermark. The list is the inbox with the incident type filter, so the
 * guessed path must not 404 — the breadcrumb for an incident links here.
 */
export default function IncidentsIndex(): never {
    permanentRedirect('/dashboard/operations?type=incident')
}
