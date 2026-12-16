import z from 'zod/v4'

import { standard } from '@deployer/orpc-utils'

import { runtimeDeploymentSchema, runtimeErrorContracts } from './protocol'

/**
 * The deployment this runtime is currently serving.
 *
 * A zero-input GET: the runtime resolves everything from the workload identity
 * on its credential, so a caller learns organization, environment and release
 * without passing identifiers it might get wrong.
 */
export const runtimeMetaDeploymentContract = standard
    .zod(runtimeDeploymentSchema, 'runtimeDeployment')
    .read()
    .path('/v1/meta/deployment')
    .input(z.object({}))
    .output(runtimeDeploymentSchema)
    .errors((e) => [...runtimeErrorContracts(e)])
    .build()
