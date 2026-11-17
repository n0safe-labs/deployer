/**
 * Service detail tabs, resolved from the URL.
 *
 * `overview`, `configuration` and `logs` are service routes, so
 * `useSelectedLayoutSegment()` is the state and there is nothing extra to
 * persist. `configuration` covers its sub-pages (general, provider,
 * environment, network) because the segment only names the first level.
 * `deployments` is a tab, not a route: it points at the global run list filtered
 * by service, so it is never the active segment.
 */
export const SERVICE_SECTIONS = [
    'overview',
    'configuration',
    'deployments',
    'logs',
] as const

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
