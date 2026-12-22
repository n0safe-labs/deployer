import { Context, Effect } from 'effect'

import type {
    UnixPolicyDecision,
    UnixPolicyDenied,
    UnixPolicyInput,
    UnixPolicyShape,
} from '@deployer/effect-unix'
import { runtimeProcedureForPath } from '@deployer/runtime-app-contracts'

export type RuntimePolicyMode = 'enforce' | 'shadow'

export type RuntimePolicyRequirement = {
    readonly action: string
    /** Required workload scope; null means authenticated is enough. */
    readonly scope: string | null
    /** Whether this procedure is a long-lived stream for quota purposes. */
    readonly stream?: boolean
}

export type RuntimeEffectivePolicy = {
    readonly allowedFeatures: readonly string[]
    readonly deniedProcedures: readonly string[]
    readonly allowedScopes: readonly string[]
    readonly scopeKind?: string
    readonly scopeRef?: string | null
    readonly revision?: number
}

export type RuntimePolicyServiceOptions = {
    readonly mode?: RuntimePolicyMode
    readonly effectivePolicy?: RuntimeEffectivePolicy
    readonly loadEffectivePolicy?: (
        input: UnixPolicyInput
    ) => Effect.Effect<RuntimeEffectivePolicy | null, unknown>
}

/**
 * Maps the runtime app door's procedure path labels to their audit action
 * and required workload scope, derived from the shared procedure registry.
 */
export function runtimePolicyRequirement(
    input: Pick<UnixPolicyInput, 'procedure' | 'method'>
): RuntimePolicyRequirement | undefined {
    const definition = runtimeProcedureForPath(input.procedure, input.method)
    if (definition === undefined) return undefined
    return {
        action: definition.action,
        scope: definition.scope,
        ...(definition.stream === true ? { stream: true as const } : {}),
    }
}

/**
 * App-door policy for the node-agent runtime socket.
 *
 * `enforce` (default) refuses with a typed 403 `PERMISSION_DENIED` via the
 * transport policy port; `shadow` returns the same denial flagged as shadow
 * mode so the transport logs it and lets the request proceed. Unknown
 * procedures and a missing/failed effective policy fail closed. The effective
 * policy (when configured or loaded) additionally restricts advertised
 * features, denied procedures and allowed scopes.
 */
export class RuntimePolicyServiceLive implements UnixPolicyShape {
    private readonly mode: RuntimePolicyMode
    private readonly effectivePolicy: RuntimeEffectivePolicy | undefined
    private readonly loadEffectivePolicy:
        | ((
              input: UnixPolicyInput
          ) => Effect.Effect<RuntimeEffectivePolicy | null, unknown>)
        | undefined

    constructor(
        options: RuntimePolicyMode | RuntimePolicyServiceOptions = 'enforce'
    ) {
        if (typeof options === 'string') {
            this.mode = options
            this.effectivePolicy = undefined
            this.loadEffectivePolicy = undefined
            return
        }
        this.mode = options.mode ?? 'enforce'
        this.effectivePolicy = options.effectivePolicy
        this.loadEffectivePolicy = options.loadEffectivePolicy
    }

    private denied(
        action: string,
        scope: string | null,
        stream: boolean
    ): UnixPolicyDenied {
        return {
            allowed: false,
            action,
            scope,
            ...(stream ? { stream: true } : {}),
            ...(this.mode === 'shadow'
                ? { mode: 'shadow' as const }
                : { mode: 'enforce' as const }),
        }
    }

    /**
     * Read-only effective-policy introspection for `meta.whoami`. Returns the
     * configured/loaded policy or null when unavailable; never fabricates a
     * policy and leaves `authorize`'s fail-closed behavior untouched.
     */
    describeEffectivePolicy(
        input?: UnixPolicyInput
    ): Effect.Effect<RuntimeEffectivePolicy | null> {
        return Effect.gen({ self: this }, function* () {
            if (this.effectivePolicy !== undefined) {
                return this.effectivePolicy
            }
            if (this.loadEffectivePolicy === undefined || input === undefined) {
                return null
            }
            return yield* this.loadEffectivePolicy(input).pipe(
                Effect.map((policy) => policy ?? null),
                Effect.catch(() => Effect.succeed(null))
            )
        })
    }

    authorize(input: UnixPolicyInput): Effect.Effect<UnixPolicyDecision> {
        return Effect.gen({ self: this }, function* () {
            const requirement = runtimePolicyRequirement(input)
            if (requirement === undefined) {
                return this.denied(input.procedure, null, false)
            }
            const stream = requirement.stream === true

            let policy: RuntimeEffectivePolicy | null | undefined
            if (this.effectivePolicy !== undefined) {
                policy = this.effectivePolicy
            } else if (this.loadEffectivePolicy !== undefined) {
                policy = yield* this.loadEffectivePolicy(input).pipe(
                    Effect.catch(() => Effect.succeed(null))
                )
            }

            if (
                this.loadEffectivePolicy !== undefined &&
                this.effectivePolicy === undefined &&
                policy === null
            ) {
                return this.denied(
                    requirement.action,
                    requirement.scope,
                    stream
                )
            }

            if (policy !== undefined && policy !== null) {
                if (
                    requirement.scope !== null &&
                    !policy.allowedScopes.includes(requirement.scope)
                ) {
                    return this.denied(
                        requirement.action,
                        requirement.scope,
                        stream
                    )
                }
                const definition = runtimeProcedureForPath(
                    input.procedure,
                    input.method
                )
                if (
                    definition?.feature != null &&
                    !policy.allowedFeatures.includes(definition.feature)
                ) {
                    return this.denied(
                        requirement.action,
                        requirement.scope,
                        stream
                    )
                }
                if (
                    definition !== undefined &&
                    policy.deniedProcedures.includes(definition.id)
                ) {
                    return this.denied(
                        requirement.action,
                        requirement.scope,
                        stream
                    )
                }
            }

            if (
                requirement.scope !== null &&
                !input.workload.scopes.includes(requirement.scope)
            ) {
                return this.denied(
                    requirement.action,
                    requirement.scope,
                    stream
                )
            }

            return {
                allowed: true,
                action: requirement.action,
                scope: requirement.scope,
                ...(stream ? { stream: true } : {}),
            }
        })
    }
}

export type RuntimePolicyServiceShape = UnixPolicyShape & {
    readonly describeEffectivePolicy: (
        input?: UnixPolicyInput
    ) => Effect.Effect<RuntimeEffectivePolicy | null>
}

/** The runtime app door's policy tag; `live` is the implementation class above. */
export class RuntimePolicyService extends Context.Service<
    RuntimePolicyService,
    RuntimePolicyServiceShape
>()('node-agent/RuntimePolicyService') {
    static readonly live = RuntimePolicyServiceLive
}
