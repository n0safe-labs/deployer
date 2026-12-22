import { Context, Effect, Result } from 'effect'

import type { WorkloadAssertionClaims } from '@deployer/runtime-app-contracts'
import type { PlatformSecret } from '@deployer/shared/core/modules/auth/orpc/secrets'

import { RuntimeAppPlatformSecretBindingsService } from './runtime-app.platform-secret-bindings.service'
import type { RuntimeAppPlatformSecretBindingsRepository } from './runtime-app.platform-secret-bindings.repository'
import type { RuntimeAppStepUpService } from './runtime-app.step-up.service'
import type { SidecarEnvRef } from './runtime-app.sidecars.rules'

export const RUNTIME_APP_SIDECAR_ENV_DEPENDENCY = 'platform-secrets'
export const RUNTIME_APP_SIDECAR_ENV_MANUAL_PATH =
    'Operator settings → Secrets / runtime-app secret bindings'

export type RuntimeAppSidecarEnvRefusal = {
    readonly code: 'secret_binding_unavailable'
    readonly dependency: string
    readonly manualPath: string
    readonly message: string
    readonly unavailable?: boolean
}

export type RuntimeAppSidecarEnvResolution =
    | { readonly ok: true; readonly env: Record<string, string> }
    | { readonly ok: false; readonly refusal: RuntimeAppSidecarEnvRefusal }

export type RuntimeAppSidecarEnvResolverRequirements =
    | RuntimeAppPlatformSecretBindingsService
    | RuntimeAppPlatformSecretBindingsRepository
    | RuntimeAppStepUpService
    | PlatformSecret

export type RuntimeAppSidecarEnvResolverShape = {
    readonly resolve: (
        claims: WorkloadAssertionClaims,
        refs: readonly SidecarEnvRef[],
        proofs?: Readonly<Record<string, string>>
    ) => Effect.Effect<
        RuntimeAppSidecarEnvResolution,
        never,
        RuntimeAppSidecarEnvResolverRequirements
    >
}

const UUID_PATTERN =
    /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i

function refusal(input: {
    readonly message: string
    readonly dependency?: string
    readonly manualPath?: string
    readonly unavailable?: boolean
}): RuntimeAppSidecarEnvResolution {
    return {
        ok: false,
        refusal: {
            code: 'secret_binding_unavailable',
            dependency: input.dependency ?? RUNTIME_APP_SIDECAR_ENV_DEPENDENCY,
            manualPath: input.manualPath ?? RUNTIME_APP_SIDECAR_ENV_MANUAL_PATH,
            message: input.message,
            ...(input.unavailable === true ? { unavailable: true } : {}),
        },
    }
}

function bindingResolveInput(
    secretRef: string,
    stepUpProof: string
):
    | { readonly bindingId: string; readonly stepUpProof: string }
    | {
          readonly ref: string
          readonly stepUpProof: string
      } {
    const trimmed = secretRef.trim()
    return UUID_PATTERN.test(trimmed)
        ? { bindingId: trimmed, stepUpProof }
        : { ref: trimmed, stepUpProof }
}

function refusalFromBindingError(
    error: {
        readonly code: string
        readonly reason: string
        readonly statusCode: number
        readonly details: Record<string, unknown>
    },
    envName: string
): RuntimeAppSidecarEnvResolution {
    const details = error.details ?? {}
    const dependency =
        typeof details.dependency === 'string' &&
        details.dependency.trim().length > 0
            ? details.dependency
            : RUNTIME_APP_SIDECAR_ENV_DEPENDENCY
    const manualPath =
        typeof details.manualPath === 'string' &&
        details.manualPath.trim().length > 0
            ? details.manualPath
            : RUNTIME_APP_SIDECAR_ENV_MANUAL_PATH
    const unavailable =
        error.code === 'UNAVAILABLE' ||
        error.statusCode >= 500 ||
        error.reason === 'step_up_unavailable'
    return refusal({
        dependency,
        manualPath,
        unavailable,
        message: `Sidecar secret env reference '${envName}' could not be resolved (${error.reason})`,
    })
}

/**
 * Injectable sidecar env-ref resolver. The live implementation resolves each
 * reference through the H03 platform-secret binding resolver with the caller's
 * verified workload claims and per-env step-up proof. Any missing proof,
 * out-of-scope binding, grant failure or unavailable binding refuses the whole
 * env map: no partial env, secret value, proof or sealed reference is returned
 * in errors, audits or events.
 */
export class RuntimeAppSidecarEnvResolver extends Context.Service<
    RuntimeAppSidecarEnvResolver,
    RuntimeAppSidecarEnvResolverShape
>()('runtime/RuntimeAppSidecarEnvResolver') {
    static readonly live = class RuntimeAppSidecarEnvResolverImpl implements RuntimeAppSidecarEnvResolverShape {
        resolve(
            claims: WorkloadAssertionClaims,
            refs: readonly SidecarEnvRef[],
            proofs: Readonly<Record<string, string>> = {}
        ): ReturnType<RuntimeAppSidecarEnvResolverShape['resolve']> {
            return Effect.gen(function* () {
                if (refs.length === 0) {
                    return { ok: true as const, env: {} }
                }
                const validated: Array<readonly [SidecarEnvRef, string]> = []
                for (const ref of refs) {
                    const proof = Object.prototype.hasOwnProperty.call(
                        proofs,
                        ref.name
                    )
                        ? proofs[ref.name]
                        : undefined
                    if (
                        typeof proof !== 'string' ||
                        proof.trim().length === 0
                    ) {
                        return refusal({
                            message: `Step-up proof is required to resolve sidecar secret env reference '${ref.name}'`,
                        })
                    }
                    validated.push([ref, proof])
                }
                const bindings = yield* RuntimeAppPlatformSecretBindingsService
                const entries: Array<[string, string]> = []
                for (const [ref, proof] of validated) {
                    const resolved = yield* Effect.result(
                        bindings.resolve(
                            claims,
                            bindingResolveInput(ref.secretRef, proof)
                        )
                    )
                    if (Result.isFailure(resolved)) {
                        return refusalFromBindingError(
                            resolved.failure,
                            ref.name
                        )
                    }
                    entries.push([ref.name, resolved.success.value])
                }
                return { ok: true as const, env: Object.fromEntries(entries) }
            })
        }
    }
}
