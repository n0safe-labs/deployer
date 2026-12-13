import z from 'zod/v4'

import { standard, standardDomainErrorContracts } from '@deployer/orpc-utils'

import { runtimeInfoSchema } from './protocol'

/**
 * What this runtime supports, and the protocol range it accepts.
 *
 * A zero-input GET so a client can perform the protocol handshake as its first
 * call. The agent still authenticates the request like any other; "zero input"
 * means no parameters, not no credential.
 */
export const runtimeInfoContract = standard
    .zod(runtimeInfoSchema, 'runtimeInfo')
    .list()
    .path('/v1/meta')
    .input(z.object({}))
    .output(runtimeInfoSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()
