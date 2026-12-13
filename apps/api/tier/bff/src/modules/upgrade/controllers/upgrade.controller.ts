import { Controller } from '@nestjs/common'
import { Implement } from '@orpc/nest'

import { bffContract } from '@deployer/bff-contracts'
import { accessDelegated, procedure } from '@deployer/nest-effect'

import {
    requireAuth,
    requirePlatformRole,
} from '@/core/modules/auth/orpc/middlewares'

import { UpgradeService } from '../services/upgrade.service'

/** Platform administration/operations: the same gate the backups screen uses. */
const UPGRADE_ROLES = ['superAdmin', 'admin', 'operator'] as const

const DELEGATED =
    'the orchestrator owns the upgrade journal, plan/operation ids, image and version checks, health gate and terminal states; the BFF adds only the platform-operations gate, the confirmation rule, the preflight it can prove, the platform backup begin takes, and the durable run history'

const contract = bffContract.upgrade

/**
 * Platform upgrade (`/upgrade`).
 *
 * Reads and mutations are platform admin/operator only. Every mutation forwards
 * `confirm: true`; the service refuses without it even if transport validation
 * is bypassed. Apply and rollback name the id the coordinator issued — the
 * console never sends a version or an image.
 */
@Controller()
export class UpgradeController {
    @Implement(contract.status)
    status() {
        return procedure(contract.status)
            .use(requireAuth())
            .use(requirePlatformRole([...UPGRADE_ROLES]))
            .use(accessDelegated(DELEGATED))
            .effect(function* () {
                const upgrade = yield* UpgradeService
                return yield* upgrade.status()
            })
    }

    @Implement(contract.updates)
    updates() {
        return procedure(contract.updates)
            .use(requireAuth())
            .use(requirePlatformRole([...UPGRADE_ROLES]))
            .use(accessDelegated(DELEGATED))
            .effect(function* () {
                const upgrade = yield* UpgradeService
                return yield* upgrade.updates()
            })
    }

    @Implement(contract.plan)
    plan() {
        return procedure(contract.plan)
            .use(requireAuth())
            .use(requirePlatformRole([...UPGRADE_ROLES]))
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input, context }) {
                const upgrade = yield* UpgradeService
                return yield* upgrade.plan(
                    { confirm: input.confirm, channel: input.channel },
                    context.auth.requireAuth().user.id
                )
            })
    }

    @Implement(contract.begin)
    begin() {
        return procedure(contract.begin)
            .use(requireAuth())
            .use(requirePlatformRole([...UPGRADE_ROLES]))
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const upgrade = yield* UpgradeService
                return yield* upgrade.begin(input.planId, input.confirm)
            })
    }

    @Implement(contract.apply)
    apply() {
        return procedure(contract.apply)
            .use(requireAuth())
            .use(requirePlatformRole([...UPGRADE_ROLES]))
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const upgrade = yield* UpgradeService
                return yield* upgrade.apply(input.operationId, input.confirm)
            })
    }

    @Implement(contract.rollback)
    rollback() {
        return procedure(contract.rollback)
            .use(requireAuth())
            .use(requirePlatformRole([...UPGRADE_ROLES]))
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const upgrade = yield* UpgradeService
                return yield* upgrade.rollback(input.operationId, input.confirm)
            })
    }

    @Implement(contract.preflight)
    preflight() {
        return procedure(contract.preflight)
            .use(requireAuth())
            .use(requirePlatformRole([...UPGRADE_ROLES]))
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const upgrade = yield* UpgradeService
                return yield* upgrade.preflight(input, new Date().toISOString())
            })
    }

    @Implement(contract.runs)
    runs() {
        return procedure(contract.runs)
            .use(requireAuth())
            .use(requirePlatformRole([...UPGRADE_ROLES]))
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const upgrade = yield* UpgradeService
                return yield* upgrade.runs(
                    (input).query.limit
                )
            })
    }
}
