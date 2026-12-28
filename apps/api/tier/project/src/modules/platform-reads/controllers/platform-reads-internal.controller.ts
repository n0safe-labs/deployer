import { Controller } from '@nestjs/common'
import { Implement } from '@orpc/nest'

import { accessDelegated, procedure } from '@deployer/nest-effect'
import { projectInternalContract } from '@deployer/project-contracts'
import { requireSystemActor } from '@deployer/shared/core/modules/auth/orpc/middlewares'

import { PlatformReadsRepository } from '../repositories/platform-reads.repository'

/**
 * Project owns services, projects, groups and the status page settings stored
 * on root groups. Peers read those aggregates through this peer contract
 * instead of querying project's tables directly; the signed system actor is
 * scoped to audience `project`.
 */
const DELEGATED_REASON =
    'project owns services, projects, groups and status-page settings; peers read these aggregates through this peer contract, and the system actor is scoped to audience project'

/**
 * The peer read surface for platform inventory, service labels and published
 * status pages.
 *
 * ── NO INJECTION ────────────────────────────────────────────────────────────
 * `.effect()` resolves `PlatformReadsRepository` from `effect/context`, which
 * the module provides. Every handler only reads.
 */
@Controller()
export class PlatformReadsInternalController {
    @Implement(projectInternalContract.platformInventoryCounts)
    platformInventoryCounts() {
        return procedure(projectInternalContract.platformInventoryCounts)
            .use(requireSystemActor('project'))
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* () {
                const repository = yield* PlatformReadsRepository
                return yield* repository.inventoryCounts()
            })
    }

    @Implement(projectInternalContract.serviceLabels)
    serviceLabels() {
        return procedure(projectInternalContract.serviceLabels)
            .use(requireSystemActor('project'))
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* ({ input }) {
                const repository = yield* PlatformReadsRepository
                return yield* repository.serviceLabels(input)
            })
    }

    @Implement(projectInternalContract.statusPageResolve)
    statusPageResolve() {
        return procedure(projectInternalContract.statusPageResolve)
            .use(requireSystemActor('project'))
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* ({ input }) {
                const repository = yield* PlatformReadsRepository
                const page = yield* repository.readStatusPage(input.slug)
                return { page }
            })
    }

    @Implement(projectInternalContract.statusPageSlugTaken)
    statusPageSlugTaken() {
        return procedure(projectInternalContract.statusPageSlugTaken)
            .use(requireSystemActor('project'))
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* ({ input }) {
                const repository = yield* PlatformReadsRepository
                const taken = yield* repository.slugTaken(
                    input.slug,
                    input.excludeRootId
                )
                return { taken }
            })
    }
}
