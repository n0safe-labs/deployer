import z from 'zod/v4'

import { standard } from '@deployer/orpc-utils'

import { runtimeErrorContracts } from '../meta/protocol'
import { runtimeServiceNameSchema, runtimeServiceSchema } from './service'

const runtimeServiceOps = standard.zod(runtimeServiceSchema, 'runtimeService')

// Resolve one service by name: the lookup the node agent and SDK perform before
// dialing an endpoint. The name is a path parameter so the path itself is the
// cacheable key and an empty name cannot reach the resolver.
export const runtimeResolveContract = runtimeServiceOps
    .read()
    .path('/v1/discovery/services/{name}')
    .input((b) => b.params(z.object({ name: runtimeServiceNameSchema })))
    .output(runtimeServiceSchema)
    .errors((e) => [...runtimeErrorContracts(e)])
    .build()
