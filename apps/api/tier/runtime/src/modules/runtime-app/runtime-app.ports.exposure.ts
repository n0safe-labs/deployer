import { Context } from 'effect'

import type { WorkloadAssertionClaims } from '@deployer/runtime-app-contracts'

import type { RuntimePortPublicationRecord } from './runtime-app.ports.rules'

export const RUNTIME_APP_PORT_EXPOSURE_DEPENDENCY = 'ingress-provider'
export const RUNTIME_APP_PORT_EXPOSURE_MANUAL_PATH =
    'Operator → Network → Ingress (add a route from the public hostname to the workload port) or wire fleet ingress provider credentials'

export type RuntimeAppPortExposureRefusal = {
    readonly code: 'ingress_provider_unavailable'
    readonly dependency: string
    readonly manualPath: string
    readonly message: string
}

export type RuntimeAppPortExposureRequest = {
    readonly claims: WorkloadAssertionClaims
    readonly publication: RuntimePortPublicationRecord
    readonly publicHost: string
}

export type RuntimeAppPortExposureResult =
    | {
          readonly ok: true
          readonly provider: string
          readonly routeId: string
          readonly routeName: string
      }
    | { readonly ok: false; readonly refusal: RuntimeAppPortExposureRefusal }

export type RuntimeAppPortRevokeRequest = {
    readonly claims: WorkloadAssertionClaims
    readonly publication: RuntimePortPublicationRecord
}

export type RuntimeAppPortRevokeResult =
    | { readonly ok: true }
    | { readonly ok: false; readonly refusal: RuntimeAppPortExposureRefusal }

export type RuntimeAppPortExposurePortShape = {
    readonly expose: (
        input: RuntimeAppPortExposureRequest
    ) => Promise<RuntimeAppPortExposureResult>
    readonly revoke: (
        input: RuntimeAppPortRevokeRequest
    ) => Promise<RuntimeAppPortRevokeResult>
}

function refusal(message: string): RuntimeAppPortExposureRefusal {
    return {
        code: 'ingress_provider_unavailable',
        dependency: RUNTIME_APP_PORT_EXPOSURE_DEPENDENCY,
        manualPath: RUNTIME_APP_PORT_EXPOSURE_MANUAL_PATH,
        message,
    }
}

/**
 * Injectable public port route exposure port. The live runtime has no wired
 * ingress provider and refuses both expose and revoke with a typed refusal; no
 * fake route is ever reported. Tests provide a fake success/refusal port.
 */
export class RuntimeAppPortExposurePort extends Context.Service<
    RuntimeAppPortExposurePort,
    RuntimeAppPortExposurePortShape
>()('runtime/RuntimeAppPortExposurePort') {
    static readonly live = class RuntimeAppPortExposurePortImpl implements RuntimeAppPortExposurePortShape {
        async expose(
            _input: RuntimeAppPortExposureRequest
        ): Promise<RuntimeAppPortExposureResult> {
            return {
                ok: false,
                refusal: refusal(
                    'Public port exposure is unavailable because no ingress provider is wired to this runtime'
                ),
            }
        }

        async revoke(
            _input: RuntimeAppPortRevokeRequest
        ): Promise<RuntimeAppPortRevokeResult> {
            return {
                ok: false,
                refusal: refusal(
                    'Public port route revocation is unavailable because no ingress provider is wired to this runtime'
                ),
            }
        }
    }
}
