import { Context, Effect } from 'effect'

export type TrafficShadowObservationRequest = {
    readonly serviceId: string
    readonly environment: string
    readonly windowStartedAt: Date
    readonly windowEndedAt: Date
}

export type TrafficShadowObservationResult =
    | {
          readonly available: true
          readonly mirroredRequests: number
          readonly totalRequests: number | null
      }
    | {
          readonly available: false
          readonly reason: string
          readonly dependency: string
          readonly manualPath: string
      }

export type TrafficShadowObservationSourceShape = {
    readonly observe: (
        input: TrafficShadowObservationRequest
    ) => Effect.Effect<TrafficShadowObservationResult, never>
}

export const SHADOW_OBSERVATION_MANUAL_PATH =
    'Feed mirrored request counts from Traefik metrics/access logs or an ingress adapter into the TrafficShadowObservationSource; until a source answers, the shadow state stays unknown (null), never zero.'

/**
 * Optional observation source. The shipped live implementation is honest
 * unavailable: this runtime has no Traefik mirroring metrics reader yet, so an
 * observation attempt records `unknown` with null counts and refuses typed.
 */
export class TrafficShadowObservationSource extends Context.Service<
    TrafficShadowObservationSource,
    TrafficShadowObservationSourceShape
>()('runtime/TrafficShadowObservationSource') {
    static readonly live = class TrafficShadowObservationSourceImpl implements TrafficShadowObservationSourceShape {
        observe(
            _input: TrafficShadowObservationRequest
        ): ReturnType<TrafficShadowObservationSourceShape['observe']> {
            return Effect.succeed({
                available: false,
                reason: 'No mirroring observation source is configured in this runtime; mirrored request counts remain unknown',
                dependency: 'traefik mirroring metrics/access logs',
                manualPath: SHADOW_OBSERVATION_MANUAL_PATH,
            })
        }
    }
}
