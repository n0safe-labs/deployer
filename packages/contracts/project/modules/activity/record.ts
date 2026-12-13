import { standardDomainErrorContracts } from '@deployer/orpc-utils'

import {
    projectActivityRecordInputSchema,
    projectActivityRecordedOps,
    projectActivityRecordedSchema,
} from './shared'

/**
 * POST /activity — append one feed entry. INTERNAL WRITER ONLY.
 *
 * Owning services call this (deployment lifecycle, membership writes, the
 * comments writer stamping `comment_posted`); there is no browser path to it
 * — the BFF contract has no `record` procedure. The caller is another tier,
 * so `actorId`/`actorKind` are taken as stated, subject to the one invariant
 * (a `user` act names the user). The project tier stamps `organizationId`
 * from the project row; the caller never supplies it. Watch fan-out happens
 * on this write, server-side.
 */
export const activityRecordContract = projectActivityRecordedOps
    .create()
    .path('/activity')
    .input((b) => b.body(projectActivityRecordInputSchema))
    .output(projectActivityRecordedSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()
