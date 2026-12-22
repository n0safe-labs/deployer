import type {
    ReleaseGateCandidateTarget,
    ReleaseGateHttpMethod,
    TrafficShadowDescriptor,
    TrafficShadowMatch,
} from '@deployer/runtime-contracts/modules/deployment/release-gate'

import { validateCandidateTarget } from '../release-gate/release-gate.rules'

import type { TrafficShadowRefusalCode } from './traffic-shadow.errors'

export const MAX_SHADOW_HEADER_MATCHES = 20
export const MAX_SHADOW_METHODS = 10

export type ShadowPolicyValidation =
    | {
          readonly ok: true
          readonly candidate: ReleaseGateCandidateTarget
          readonly samplePercent: number
          readonly headerMatches: Readonly<Record<string, string>> | null
          readonly methods: readonly ReleaseGateHttpMethod[] | null
          readonly pathPrefix: string | null
      }
    | {
          readonly ok: false
          readonly code: TrafficShadowRefusalCode
          readonly reason: string
          readonly dependency?: string | null
          readonly manualPath?: string | null
      }

export type ShadowDescriptorInput = {
    readonly policyId: string
    readonly serviceId: string
    readonly environment: string
    readonly primaryServiceName: string
    readonly backendUrl: string
    readonly samplePercent: number
    readonly headerMatches: Readonly<Record<string, string>> | null
    readonly methods: readonly ReleaseGateHttpMethod[] | null
    readonly pathPrefix: string | null
}

function fail(
    code: TrafficShadowRefusalCode,
    reason: string,
    options: {
        readonly dependency?: string | null
        readonly manualPath?: string | null
    } = {}
): Extract<ShadowPolicyValidation, { readonly ok: false }> {
    return {
        ok: false,
        code,
        reason,
        dependency: options.dependency ?? null,
        manualPath: options.manualPath ?? null,
    }
}

function dnsSlug(value: string): string {
    const slug = value
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-+|-+$/g, '')
        .slice(0, 63)
        .replace(/-+$/g, '')
    return slug === '' ? 'app' : slug
}

/**
 * The conventional lane service key for a deployment route, mirroring
 * platform-routes-source's `routeNameFromHost(dnsLabel(serviceId, environment))`
 * + `-svc`. Callers may override it with the actual `route.service` when wiring.
 */
export function defaultPrimaryServiceName(
    serviceId: string,
    environment: string
): string {
    const label = dnsSlug(`${serviceId}-${environment}`)
    const routeSlug = label.slice(0, 60).replace(/-+$/g, '')
    return `deploy-${routeSlug}-svc`
}

export function validateShadowPolicy(input: {
    readonly environment: string
    readonly candidate: ReleaseGateCandidateTarget
    readonly samplePercent: number
    readonly headerMatches?: Readonly<Record<string, string>> | null | undefined
    readonly methods?: readonly ReleaseGateHttpMethod[] | null | undefined
    readonly pathPrefix?: string | null | undefined
}): ShadowPolicyValidation {
    const environment = input.environment.trim()
    if (environment === '' || environment.length > 128) {
        return fail(
            'shadow_policy_invalid',
            'Traffic shadow environment must be between 1 and 128 characters'
        )
    }
    if (
        !Number.isInteger(input.samplePercent) ||
        input.samplePercent < 1 ||
        input.samplePercent > 100
    ) {
        return fail(
            'shadow_policy_invalid',
            'Traffic shadow samplePercent must be an integer between 1 and 100'
        )
    }
    const candidateCheck = validateCandidateTarget(input.candidate)
    if (!candidateCheck.ok) {
        return fail('shadow_target_invalid', candidateCheck.reason, {
            dependency: candidateCheck.dependency ?? null,
            manualPath: candidateCheck.manualPath ?? null,
        })
    }

    const headers = input.headerMatches ?? null
    if (headers !== null) {
        const entries = Object.entries(headers)
        if (entries.length > MAX_SHADOW_HEADER_MATCHES) {
            return fail(
                'shadow_policy_invalid',
                `Traffic shadow headerMatches accepts at most ${String(MAX_SHADOW_HEADER_MATCHES)} headers`
            )
        }
        for (const [key, value] of entries) {
            if (key.trim() === '' || key.length > 128 || /[\r\n]/.test(key)) {
                return fail(
                    'shadow_policy_invalid',
                    'Each traffic shadow header name must be non-empty, newline-free and at most 128 characters'
                )
            }
            if (
                value.trim() === '' ||
                value.length > 512 ||
                /[\r\n]/.test(value)
            ) {
                return fail(
                    'shadow_policy_invalid',
                    `Traffic shadow header '${key}' must have a non-empty, newline-free value of at most 512 characters`
                )
            }
        }
    }

    const methods = input.methods ?? null
    if (methods !== null) {
        if (methods.length > MAX_SHADOW_METHODS) {
            return fail(
                'shadow_policy_invalid',
                `Traffic shadow methods accepts at most ${String(MAX_SHADOW_METHODS)} methods`
            )
        }
        const unique = new Set(methods)
        if (unique.size !== methods.length) {
            return fail(
                'shadow_policy_invalid',
                'Traffic shadow methods must not contain duplicates'
            )
        }
    }

    const pathPrefix = input.pathPrefix ?? null
    if (pathPrefix !== null) {
        if (
            !pathPrefix.startsWith('/') ||
            pathPrefix.length > 255 ||
            /[\s\r\n]/.test(pathPrefix)
        ) {
            return fail(
                'shadow_policy_invalid',
                'Traffic shadow pathPrefix must start with /, contain no whitespace and be at most 255 characters'
            )
        }
    }

    return {
        ok: true,
        candidate: input.candidate,
        samplePercent: input.samplePercent,
        headerMatches: headers === null ? null : { ...headers },
        methods: methods === null ? null : [...methods],
        pathPrefix,
    }
}

export function shadowMatchOf(input: {
    readonly headerMatches: Readonly<Record<string, string>> | null
    readonly methods: readonly ReleaseGateHttpMethod[] | null
    readonly pathPrefix: string | null
}): TrafficShadowMatch | null {
    const headers = input.headerMatches ?? {}
    const methods = input.methods ?? []
    if (
        Object.keys(headers).length === 0 &&
        methods.length === 0 &&
        input.pathPrefix === null
    ) {
        return null
    }
    return {
        headers: { ...headers },
        methods: [...methods],
        pathPrefix: input.pathPrefix,
    }
}

/**
 * Pure Traefik mirroring descriptor builder matching the shared
 * `ServiceBuilder.mirroring(service, mirrors)` shape:
 *   { mirroring: { service: primaryServiceName, mirrors: [{ name, percent }] } }
 * plus the mirror backend service to publish in the lane services map.
 */
export function buildTrafficShadowDescriptor(
    input: ShadowDescriptorInput
): TrafficShadowDescriptor {
    const primary = input.primaryServiceName.trim()
    if (primary === '') {
        throw new Error('primaryServiceName must not be empty')
    }
    const serviceName = `${primary}-shadow`
    const mirrorServiceName = `${primary}-mirror`
    return {
        kind: 'traefik_mirroring',
        serviceName,
        primaryServiceName: primary,
        mirrorServiceName,
        config: {
            mirroring: {
                service: primary,
                mirrors: [
                    {
                        name: mirrorServiceName,
                        percent: input.samplePercent,
                    },
                ],
            },
        },
        mirrorBackend: {
            name: mirrorServiceName,
            url: input.backendUrl,
        },
        match: shadowMatchOf({
            headerMatches: input.headerMatches,
            methods: input.methods,
            pathPrefix: input.pathPrefix,
        }),
    }
}

export function resolveShadowBackendUrl(candidate: ReleaseGateCandidateTarget):
    | { readonly ok: true; readonly url: string }
    | {
          readonly ok: false
          readonly code: TrafficShadowRefusalCode
          readonly reason: string
      } {
    if (candidate.url !== undefined) {
        try {
            const parsed = new URL(candidate.url)
            if (
                (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') ||
                parsed.hostname === ''
            ) {
                return {
                    ok: false,
                    code: 'shadow_target_unsupported',
                    reason: 'Shadow candidate URL must be http or https',
                }
            }
            return { ok: true, url: parsed.toString() }
        } catch {
            return {
                ok: false,
                code: 'shadow_target_invalid',
                reason: 'Shadow candidate URL is invalid',
            }
        }
    }
    if (candidate.host !== undefined) {
        if (
            candidate.port === undefined ||
            !Number.isInteger(candidate.port) ||
            candidate.port < 1 ||
            candidate.port > 65_535
        ) {
            return {
                ok: false,
                code: 'shadow_target_invalid',
                reason: 'A host shadow candidate needs a port between 1 and 65535',
            }
        }
        return {
            ok: true,
            url: `http://${candidate.host}:${String(candidate.port)}`,
        }
    }
    return {
        ok: false,
        code: 'shadow_target_unsupported',
        reason: 'Only URL, host or Docker-backed container/swarm candidates can be resolved to a shadow backend',
    }
}

export function validateShadowObservation(input: {
    readonly mirroredRequests: number
    readonly totalRequests: number | null
}):
    | {
          readonly ok: true
          readonly mirroredRequests: number
          readonly totalRequests: number | null
      }
    | { readonly ok: false; readonly reason: string } {
    if (
        !Number.isInteger(input.mirroredRequests) ||
        input.mirroredRequests < 0
    ) {
        return {
            ok: false,
            reason: 'mirroredRequests must be a non-negative integer',
        }
    }
    if (input.totalRequests === null) {
        return {
            ok: true,
            mirroredRequests: input.mirroredRequests,
            totalRequests: null,
        }
    }
    if (
        !Number.isInteger(input.totalRequests) ||
        input.totalRequests < 0 ||
        input.mirroredRequests > input.totalRequests
    ) {
        return {
            ok: false,
            reason: 'totalRequests must be a non-negative integer and >= mirroredRequests',
        }
    }
    return {
        ok: true,
        mirroredRequests: input.mirroredRequests,
        totalRequests: input.totalRequests,
    }
}
