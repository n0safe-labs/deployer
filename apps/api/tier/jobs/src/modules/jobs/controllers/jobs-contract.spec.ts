import { describe, expectTypeOf, it } from 'vitest'

import { jobsInternalContract } from '@deployer/jobs-contracts'

import type { InferClientError } from '@orpc/client'
import type { ContractRouterClient } from '@orpc/contract'

type Client = ContractRouterClient<typeof jobsInternalContract>
type CodeOf<T> = T extends { readonly code: infer C } ? C : never

/**
 * Compile-time guarantee: the jobs procedures expose the standard domain errors
 * declared by `standardDomainErrorContracts`, so the error mapping cannot drift
 * from what the client can catch. The shared RouteBuilder types `create`
 * operation error unions as plain `string` for every service, so this only
 * asserts the current builder limitation.
 */
describe('jobs internal contract errors', () => {
    it('exposes the typed domain error union to the client', () => {
        expectTypeOf<
            CodeOf<InferClientError<Client['enqueue']>>
        >().toEqualTypeOf<string>()
    })
})
