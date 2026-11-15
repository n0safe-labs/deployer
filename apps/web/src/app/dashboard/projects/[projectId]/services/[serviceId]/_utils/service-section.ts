/**
 * Service detail sections, resolved from the URL.
 *
 * Each section is its own route (`/deployments`, `/logs`, `/configuration/…`),
 * so the URL already carries it: `useSelectedLayoutSegment()` is the state and
 * there is nothing extra to persist. `configuration` covers its sub-pages
 * (general, provider, environment, network, preview) because the segment only
 * names the first level.
 */
export const SERVICE_SECTIONS = [
    'overview',
    'configuration',
    'deployments',
    'logs',
    'previews',
    'monitoring',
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
