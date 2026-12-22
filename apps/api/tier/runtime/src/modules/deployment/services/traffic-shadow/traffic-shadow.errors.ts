import { domainError } from '@n0safe-labs/effect-core'

export type TrafficShadowRefusalCode =
    | 'shadow_policy_invalid'
    | 'shadow_target_invalid'
    | 'shadow_target_unavailable'
    | 'shadow_target_unsupported'
    | 'shadow_disabled'
    | 'observation_source_unavailable'
    | 'observation_invalid'

export class TrafficShadowRefused extends domainError(
    'TrafficShadowRefused',
    'validation'
)<{
    readonly code: TrafficShadowRefusalCode
    readonly reason: string
    readonly dependency: string | null
    readonly manualPath: string | null
}>() {
    override publicMessage() {
        return this.reason
    }
}

export class TrafficShadowStorageFailed extends domainError(
    'TrafficShadowStorageFailed',
    'bad_gateway'
)<{
    readonly reason: string
}>() {
    override publicMessage() {
        return this.reason
    }
}

export type TrafficShadowDomainError =
    TrafficShadowRefused | TrafficShadowStorageFailed

export function isTrafficShadowDomainError(
    error: unknown
): error is TrafficShadowDomainError {
    if (typeof error !== 'object' || error === null) return false
    const tag = (error as { readonly _tag?: unknown })._tag
    return (
        tag === 'TrafficShadowRefused' || tag === 'TrafficShadowStorageFailed'
    )
}

export function trafficShadowRefused(
    code: TrafficShadowRefusalCode,
    reason: string,
    options: {
        readonly dependency?: string | null
        readonly manualPath?: string | null
    } = {}
): TrafficShadowRefused {
    return new TrafficShadowRefused({
        code,
        reason,
        dependency: options.dependency ?? null,
        manualPath: options.manualPath ?? null,
    })
}

export function trafficShadowStorageFailed(
    reason: string
): TrafficShadowStorageFailed {
    return new TrafficShadowStorageFailed({ reason })
}
