/**
 * The public URL of a service, as far as the client can know it.
 *
 * `deployments.domainUrl` is only set when a domain binding produced it, so a
 * service on the generated ingress lanes has no recorded URL. The lanes ARE
 * part of the ingress read model (`getIngress().domains`) and every app answers
 * on `<label>.<lane domain>`, where the label is `<service>-<project>` — the
 * same rule the API applies in
 * `apps/api/shared/src/core/modules/platform-ingress/services/platform-routes-source.service.ts`.
 *
 * The rule is duplicated here because the web app cannot import API source; the
 * unit test pins it to the documented behaviour.
 */

export interface LaneDomains {
    /** Always on — loopback on every node. */
    local: string
    /** Null when the private lane is off. */
    private: string | null
    /** Null when no public lane is enabled. */
    public: string | null
}

export interface ServiceUrlInput {
    /** The URL the backend recorded on the deployment (`deployments.domainUrl`). */
    domainUrl?: string | null
    serviceName?: string | null
    projectName?: string | null
    /** Ingress visibility of the service; `public` may use the public lane. */
    visibility?: 'private' | 'public' | null
    /** `getIngress().domains`; null/undefined when that read model was not loaded. */
    lanes?: LaneDomains | null
}

export type ServiceUrlSource = 'deployment' | 'public' | 'private' | 'local'

export type ServiceUrlState =
    | { url: string; source: ServiceUrlSource }
    | { url: null; reason: string }

export const NO_PUBLIC_URL = 'No public URL yet'

/** A DNS label: lowercase alnum + dash, max 63, no leading/trailing dash. */
export function laneLabel(...parts: string[]): string {
    const label = parts
        .join('-')
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-+|-+$/g, '')
        .slice(0, 63)
        .replace(/-+$/g, '')
    return label
}

function usable(value: string | null | undefined): string | null {
    const trimmed = value?.trim()
    return trimmed ? trimmed : null
}

/** The lane a service is reachable on, most exposed first for its visibility. */
function pickLane(
    visibility: 'private' | 'public',
    lanes: LaneDomains
): { domain: string; scheme: 'http' | 'https'; source: ServiceUrlSource } | null {
    const publicDomain = usable(lanes.public)
    if (visibility === 'public' && publicDomain) {
        return { domain: publicDomain, scheme: 'https', source: 'public' }
    }
    const privateDomain = usable(lanes.private)
    if (privateDomain) {
        return { domain: privateDomain, scheme: 'http', source: 'private' }
    }
    const localDomain = usable(lanes.local)
    if (localDomain) {
        return { domain: localDomain, scheme: 'http', source: 'local' }
    }
    return null
}

export function serviceUrl(input: ServiceUrlInput): ServiceUrlState {
    const recorded = usable(input.domainUrl)
    if (recorded) return { url: recorded, source: 'deployment' }

    const serviceName = usable(input.serviceName)
    const projectName = usable(input.projectName)
    if (!serviceName || !projectName) {
        return {
            url: null,
            reason: `${NO_PUBLIC_URL} — this deployment has no domain mapped, and the service/project name needed to derive the lane host is not available.`,
        }
    }

    const lanes = input.lanes
    if (!lanes) {
        return {
            url: null,
            reason: `${NO_PUBLIC_URL} — no domain is mapped to this deployment and the ingress lanes were not reported (\`getIngress().domains\`).`,
        }
    }

    const lane = pickLane(input.visibility ?? 'public', lanes)
    if (!lane) {
        return {
            url: null,
            reason: `${NO_PUBLIC_URL} — no domain is mapped to this deployment and no ingress lane domain is enabled.`,
        }
    }

    return {
        url: `${lane.scheme}://${laneLabel(serviceName, projectName)}.${lane.domain}`,
        source: lane.source,
    }
}
