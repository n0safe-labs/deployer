import { standardDomainErrorContracts } from '@deployer/orpc-utils'

import {
    projectActivityListInputSchema,
    projectActivityPageOps,
    projectActivityPageSchema,
} from './shared'

/**
 * GET /activity — one project's feed, newest first.
 *
 * Permission-checked server-side (project `read`). `kinds`/`actorId`/`from`/
 * `to` filter before pagination, so `total` is the filtered count.
 */
export const activityListContract = projectActivityPageOps
    .list()
    .path('/activity')
    .input((b) => b.query(projectActivityListInputSchema))
    .output(projectActivityPageSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()
