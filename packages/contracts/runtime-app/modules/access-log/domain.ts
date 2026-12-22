import z from 'zod/v4'

import { standard } from '@deployer/orpc-utils'

import { runtimeErrorContracts } from '../meta/protocol'
import { accessLogSourcesResponseSchema } from './index'

/** Domain-app route on runtime-tier (called by the node-agent gateway). */
export const runtimeDomainAppAccessLogSourcesContract = standard
    .zod(accessLogSourcesResponseSchema, 'domainAppAccessLogSources')
    .list()
    .path('/app/v1/runtime/access-log/sources')
    .input(z.object({}))
    .output(accessLogSourcesResponseSchema)
    .errors((e) => [...runtimeErrorContracts(e)])
    .build()
