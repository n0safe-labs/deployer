/**
 * Service workspace tabs, resolved from the URL.
 *
 * The strip is exactly three route-backed tabs: Overview, Logs, Configuration.
 * Deployments is an outbound link to the global run ledger (`?service=`), not a
 * tab of this workspace, so it is never the active segment.
 *
 * `configuration` covers its sub-pages (runtime, build, variables, network)
 * because `useSelectedLayoutSegment()` only names the first level.
 */
export const SERVICE_SECTIONS = ['overview', 'logs', 'configuration'] as const

export type ServiceSection = (typeof SERVICE_SECTIONS)[number]

export const DEFAULT_SERVICE_SECTION: ServiceSection = 'overview'

/** `null` is the service root (Overview); unknown segments also fall back. */
export function serviceSectionFromSegment(
    segment: string | null
): ServiceSection {
    return (
        SERVICE_SECTIONS.find((section) => section === segment) ??
        DEFAULT_SERVICE_SECTION
    )
}
