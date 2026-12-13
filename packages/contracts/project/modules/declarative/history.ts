import z from 'zod/v4'

import { standard, standardDomainErrorContracts } from '@deployer/orpc-utils'

import {
    declarativeHistoryPageSchema,
    declarativeHistoryQuerySchema,
} from './schemas'

const declarativeHistoryOps = standard.zod(
    declarativeHistoryPageSchema,
    'declarativeHistory'
)

/**
 * GET /projects/{projectId}/declarative/history
 *
 * The durable plan/apply log. `refused` rows are kept: a stale plan is part of
 * the audit trail, not an error to hide. Secret refs are name/ref/hash/present.
 */
export const declarativeHistoryContract = declarativeHistoryOps
    .list()
    .summary('List declarative plan/apply history')
    .path('/declarative/history')
    .input((b) =>
        b
            .params((p) => p`/${p('projectId', z.uuid())}/declarative/history`)
            .query(declarativeHistoryQuerySchema)
    )
    .output(declarativeHistoryPageSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()
