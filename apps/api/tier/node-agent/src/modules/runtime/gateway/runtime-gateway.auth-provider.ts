import { Effect } from 'effect'

import { UnixAuthError } from '@deployer/effect-unix'
import type {
    UnixAuthInput,
    UnixAuthProviderShape,
    WorkloadPrincipal,
} from '@deployer/effect-unix'

import { RuntimeGatewayStore } from '../../../local/runtime-audit-store/runtime-gateway-store'
import { WorkloadTokenVerifier } from '../services/workload-token-verifier.service'

import { RuntimeGatewayError } from './runtime-gateway.errors'
import { RuntimeGatewayService } from './runtime-gateway.service'

import type { AgentStore } from '../../../local/agent-store/agent-store'
import type { NodeIdentity } from '../../mesh/services/node-identity.service'
import type { NodeState } from '../../node/services/node-state/node-state.service'

export type GatewayWorkloadAuthDelegate = {
    readonly verify: (
        input: UnixAuthInput
    ) => Effect.Effect<
        WorkloadPrincipal,
        UnixAuthError,
        AgentStore | NodeState | NodeIdentity
    >
}

function authCodeFor(error: RuntimeGatewayError): string {
    switch (error.reason) {
        case 'gateway_session_invalid':
            return 'GATEWAY_SESSION_INVALID'
        case 'gateway_session_expired':
            return 'GATEWAY_SESSION_EXPIRED'
        case 'gateway_session_revoked':
            return 'GATEWAY_SESSION_REVOKED'
        case 'gateway_workload_principal_required':
            return 'GATEWAY_WORKLOAD_PRINCIPAL_REQUIRED'
        case 'gateway_audience_mismatch':
            return 'GATEWAY_SESSION_AUDIENCE_MISMATCH'
        case 'gateway_store_unavailable':
            return 'GATEWAY_SESSION_STORE_UNAVAILABLE'
        default:
            return error.reason.toUpperCase()
    }
}

/**
 * Auth provider for the local runtime Unix socket.
 *
 * `dgs_` gateway session tokens verify through `RuntimeGatewayService` and
 * resolve to a workload principal carrying the session's audience/scopes;
 * every other bearer token delegates to the existing workload verifier so
 * direct workload tokens keep working unchanged.
 */
export class RuntimeGatewayAuthProvider {
    constructor(
        private readonly delegate: GatewayWorkloadAuthDelegate = new WorkloadTokenVerifier()
    ) {}

    verify(
        input: UnixAuthInput
    ): Effect.Effect<
        WorkloadPrincipal,
        UnixAuthError,
        | RuntimeGatewayService
        | RuntimeGatewayStore
        | AgentStore
        | NodeState
        | NodeIdentity
    > {
        const token = input.token
        if (typeof token !== 'string' || !token.startsWith('dgs_')) {
            return this.delegate.verify(input)
        }
        return Effect.gen({ self: this }, function* () {
            const gateway = yield* RuntimeGatewayService
            const outcome = yield* Effect.match(
                gateway.verifySessionForAuth(token),
                {
                    onFailure: (error) => ({ ok: false as const, error }),
                    onSuccess: (value) => ({ ok: true as const, value }),
                }
            )
            if (!outcome.ok) {
                const error = outcome.error
                return yield* Effect.fail(
                    new UnixAuthError({
                        status: error.status,
                        code: authCodeFor(error),
                        message: error.message,
                    })
                )
            }
            return outcome.value.principal
        })
    }
}

export type { UnixAuthProviderShape }
