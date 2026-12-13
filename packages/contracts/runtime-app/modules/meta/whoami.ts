import z from 'zod/v4'

import { standard, standardDomainErrorContracts } from '@deployer/orpc-utils'

import { runtimeWhoamiSchema } from './protocol'

/**
 * Who this runtime is serving.
 *
 * A zero-input GET: the caller asks about ITSELF, so there is no parameter to
 * pass. Kept separate from `info` because a redeploy changes the answer while
 * the protocol stays the same.
 */
export const runtimeWhoamiContract = standard
    .zod(runtimeWhoamiSchema, 'runtimeWhoami')
    .read()
    .path('/v1/meta/whoami')
    .input(z.object({}))
    .output(runtimeWhoamiSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()
