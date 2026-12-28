import { Controller } from '@nestjs/common'
import { Implement } from '@orpc/nest'

import { accessDelegated, procedure } from '@deployer/nest-effect'
import { projectInternalContract } from '@deployer/project-contracts'
import { requireSystemActor } from '@deployer/shared/core/modules/auth/orpc/middlewares'

import { ServiceStore } from '../repositories/service.repository'

/**
 * Project owns `services`, including their metadata. Runtime's image
 * auto-update merges status keys through this peer contract instead of writing
 * project's table directly; the signed system actor is scoped to audience
 * `project`.
 */
const DELEGATED_REASON =
    'project owns services and their metadata; runtime merges auto-update status through this peer contract, and the system actor is scoped to audience project'

/**
 * The peer write surface for merging a service's metadata.
 *
 * ── WHY THIS HANDLER IS NOT ON `serviceContract` ────────────────────────────
 * It needs a signed system-actor claim with audience `project` and writes
 * service rows project owns; peers reach it over the mesh instead of writing
 * project's table directly.
 *
 * ── NO INJECTION ────────────────────────────────────────────────────────────
 * `.effect()` resolves `ServiceStore` from `effect/context`, which the module
 * provides. The store performs the single atomic JSONB merge.
 */
@Controller()
export class ServiceInternalController {
    @Implement(projectInternalContract.mergeServiceMetadata)
    mergeServiceMetadata() {
        return procedure(projectInternalContract.mergeServiceMetadata)
            .use(requireSystemActor('project'))
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* ({ input }) {
                const store = yield* ServiceStore
                const updated = yield* store.mergeMetadata(
                    input.serviceId,
                    input.patch
                )
                return { updated }
            })
    }
}
