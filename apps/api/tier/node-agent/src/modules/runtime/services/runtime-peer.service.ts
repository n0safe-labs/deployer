import { Context, Effect } from 'effect'

import type {
    PeerAssertionMintInput,
    PeerAssertionMintOutput,
    PeerAssertionVerifyInput,
    PeerAssertionVerifyOutput,
} from '@deployer/runtime-app-contracts'

import {
    RuntimePeerGateway,
    type RuntimePeerCall,
    type RuntimePeerGatewayError,
} from './runtime-peer-gateway.service'

import type { NodeState } from '../../node/services/node-state/node-state.service'

export type RuntimePeerServiceShape = {
    readonly mint: (
        call: RuntimePeerCall,
        input: PeerAssertionMintInput
    ) => Effect.Effect<
        PeerAssertionMintOutput,
        RuntimePeerGatewayError,
        RuntimePeerGateway | NodeState
    >
    readonly verify: (
        call: RuntimePeerCall,
        input: PeerAssertionVerifyInput
    ) => Effect.Effect<
        PeerAssertionVerifyOutput,
        RuntimePeerGatewayError,
        RuntimePeerGateway | NodeState
    >
}

/** Node-agent peer auth service: delegates to runtime-tier with signed delegation. */
export class RuntimePeerService extends Context.Service<
    RuntimePeerService,
    RuntimePeerServiceShape
>()('node-agent/RuntimePeerService') {
    static readonly live = class RuntimePeerServiceImpl implements RuntimePeerServiceShape {
        mint(
            call: RuntimePeerCall,
            input: PeerAssertionMintInput
        ): ReturnType<RuntimePeerServiceShape['mint']> {
            return Effect.gen(function* () {
                const gateway = yield* RuntimePeerGateway
                return yield* gateway.mintAssertion(call, input)
            })
        }

        verify(
            call: RuntimePeerCall,
            input: PeerAssertionVerifyInput
        ): ReturnType<RuntimePeerServiceShape['verify']> {
            return Effect.gen(function* () {
                const gateway = yield* RuntimePeerGateway
                return yield* gateway.verifyAssertion(call, input)
            })
        }
    }
}
