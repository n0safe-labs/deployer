import { Context, Effect } from 'effect'

import type {
    UnixPolicyDecision,
    UnixPolicyInput,
    UnixPolicyShape,
} from '@deployer/effect-unix'

export type RuntimePolicyMode = 'enforce' | 'shadow'

export type RuntimePolicyRequirement = {
    readonly action: string
    /** Required workload scope; null means authenticated is enough. */
    readonly scope: string | null
    /** Whether this procedure is a long-lived stream for quota purposes. */
    readonly stream?: boolean
}

/**
 * Maps the runtime app door's procedure path labels to their audit action
 * and required workload scope. The same scopes the runtime controller checks
 * are enforced here at the door, before rate limiting/audit/handler.
 */
export function runtimePolicyRequirement(
    input: Pick<UnixPolicyInput, 'procedure'>
): RuntimePolicyRequirement | undefined {
    const { procedure } = input
    if (procedure === '/v1/meta') {
        return { action: 'meta.info', scope: null }
    }
    if (procedure === '/v1/meta/whoami') {
        return { action: 'meta.whoami', scope: null }
    }
    if (procedure === '/v1/discovery/services') {
        return { action: 'discovery.list', scope: 'discovery' }
    }
    if (
        procedure === '/v1/discovery/services/{name}' ||
        /^\/v1\/discovery\/services\/[^/]+$/.test(procedure)
    ) {
        return { action: 'discovery.resolve', scope: 'discovery' }
    }
    if (procedure === '/v1/logs') {
        return { action: 'logs.query', scope: 'logs.read' }
    }
    if (procedure === '/v1/logs/stream') {
        return {
            action: 'logs.stream',
            scope: 'logs.read',
            stream: true,
        }
    }
    return undefined
}

/**
 * App-door policy for the node-agent runtime socket (P0-5 helper).
 *
 * `enforce` (default) refuses a missing scope with a typed 403
 * `PERMISSION_DENIED` via the transport policy port; `shadow` returns the
 * same denial flagged as shadow mode so the transport logs it and lets the
 * request proceed. Unknown procedures pass through so the router can answer
 * 404 as before; add a mapping above when a new runtime procedure is
 * introduced.
 */
export class RuntimePolicyServiceLive implements UnixPolicyShape {
    constructor(private readonly mode: RuntimePolicyMode = 'enforce') {}

    authorize(input: UnixPolicyInput): Effect.Effect<UnixPolicyDecision> {
        const requirement = runtimePolicyRequirement(input)
        if (requirement === undefined) {
            return Effect.succeed({
                allowed: true,
                action: input.procedure,
                scope: null,
            })
        }
        const stream = requirement.stream === true ? { stream: true } : {}
        if (
            requirement.scope === null ||
            input.workload.scopes.includes(requirement.scope)
        ) {
            return Effect.succeed({
                allowed: true,
                action: requirement.action,
                scope: requirement.scope,
                ...stream,
            })
        }
        return Effect.succeed({
            allowed: false,
            action: requirement.action,
            scope: requirement.scope,
            ...stream,
            ...(this.mode === 'shadow'
                ? { mode: 'shadow' as const }
                : { mode: 'enforce' as const }),
        })
    }
}

/** The runtime app door's policy tag; `live` is the implementation class above. */
export class RuntimePolicyService extends Context.Service<
    RuntimePolicyService,
    UnixPolicyShape
>()('node-agent/RuntimePolicyService') {
    static readonly live = RuntimePolicyServiceLive
}
