import z from 'zod/v4'

import { standard } from '@deployer/orpc-utils'

import { runtimeErrorContracts } from '../meta/protocol'
import { runtimeServiceSchema } from './service'

const runtimeServiceOps = standard.zod(runtimeServiceSchema, 'runtimeService')

// The rows are wrapped in `{ services }` rather than returned as a bare array:
// the response can then grow a field (a revision, a cursor) without breaking a
// consumer that already destructures it.
export const runtimeListServicesContract = runtimeServiceOps
    .list()
    .path('/v1/discovery/services')
    .input(z.object({}))
    .output(z.object({ services: z.array(runtimeServiceSchema) }))
    .errors((e) => [...runtimeErrorContracts(e)])
    .build()
