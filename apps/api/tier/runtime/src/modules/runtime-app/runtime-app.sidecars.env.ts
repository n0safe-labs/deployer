import { Context } from 'effect'

import type { WorkloadAssertionClaims } from '@deployer/runtime-app-contracts'

import type { SidecarEnvRef } from './runtime-app.sidecars.rules'

export const RUNTIME_APP_SIDECAR_ENV_DEPENDENCY = 'platform-secrets'
export const RUNTIME_APP_SIDECAR_ENV_MANUAL_PATH =
    'Operator settings → Secrets / runtime-app secret bindings'

export type RuntimeAppSidecarEnvRefusal = {
    readonly code: 'secret_binding_unavailable'
    readonly dependency: typeof RUNTIME_APP_SIDECAR_ENV_DEPENDENCY
    readonly manualPath: string
    readonly message: string
}

export type RuntimeAppSidecarEnvResolution =
    | { readonly ok: true; readonly env: Record<string, string> }
    | { readonly ok: false; readonly refusal: RuntimeAppSidecarEnvRefusal }

export type RuntimeAppSidecarEnvResolverShape = {
    readonly resolve: (
        claims: WorkloadAssertionClaims,
        refs: readonly SidecarEnvRef[]
    ) => Promise<RuntimeAppSidecarEnvResolution>
}

function refusal(): RuntimeAppSidecarEnvResolution {
    return {
        ok: false,
        refusal: {
            code: 'secret_binding_unavailable',
            dependency: RUNTIME_APP_SIDECAR_ENV_DEPENDENCY,
            manualPath: RUNTIME_APP_SIDECAR_ENV_MANUAL_PATH,
            message:
                'Sidecar secret env references cannot be resolved because platform secret bindings are not wired to the live sidecar resolver',
        },
    }
}

/**
 * Injectable sidecar env-ref resolver. The live implementation never invents a
 * secret value: with no platform-secret binding resolver wired in this runtime
 * it returns a typed refusal naming the missing dependency. Tests inject a fake
 * success/refusal implementation.
 */
export class RuntimeAppSidecarEnvResolver extends Context.Service<
    RuntimeAppSidecarEnvResolver,
    RuntimeAppSidecarEnvResolverShape
>()('runtime/RuntimeAppSidecarEnvResolver') {
    static readonly live = class RuntimeAppSidecarEnvResolverImpl implements RuntimeAppSidecarEnvResolverShape {
        async resolve(
            _claims: WorkloadAssertionClaims,
            refs: readonly SidecarEnvRef[]
        ): Promise<RuntimeAppSidecarEnvResolution> {
            if (refs.length === 0) return { ok: true, env: {} }
            return refusal()
        }
    }
}
