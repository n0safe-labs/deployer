import { Controller } from '@nestjs/common'
import { Implement } from '@orpc/nest'

import {
    accessRequired,
    accessSelf,
    procedure,
} from '@deployer/nest-effect'
import { configRepoContract } from '@deployer/project-contracts'
import { requireAuth } from '@deployer/shared/core/modules/auth/orpc/middlewares/middlewares'

import {
    actorFromContext,
    isPlatformAdmin,
} from '@deployer/shared/core/utils/actor.utils'

import { Settings } from '@project/core/access/project.resources'

import { ConfigRepoForbidden } from '../domain/config-repo.errors'
import { ConfigRepoService } from '../services/config-repo.service'

const SESSION_REASON =
    'the config repository is platform-wide and carries no project scope; this read acts on the caller own session and every write requires a platform operator'

const REVISION_REASON =
    'the revision ledger is per-resource; the service loads the owning project and requires read membership before returning'

const RESTORE_REASON =
    'a restore is a config write; the service loads the owning project and requires admin membership before appending a revision'

function assertOperator(context: Parameters<typeof actorFromContext>[0]) {
    const actor = actorFromContext(context)
    if (!isPlatformAdmin(actor.role)) {
        throw new ConfigRepoForbidden({
            reason: 'Only a platform operator may apply or roll back configuration',
        })
    }
    return actor
}

/**
 * The git-backed config repository's surface (FEAT-160).
 *
 * Reads (status, plan, drift, history, managed) need a session. Writes (apply,
 * rollback, sync, publishPreview, publish) are operator work: a repository
 * commit can change every project on the platform, so it is not a per-project
 * permission. The write declarations name `settings:manage`; `assertOperator`
 * stays as defense in depth. Revisions/diff/restore are per-resource; the
 * service loads the owning project and checks membership before answering.
 */
@Controller()
export class ConfigRepoController {
    @Implement(configRepoContract.status)
    status() {
        return procedure(configRepoContract.status)
            .use(requireAuth())
            .use(
                accessSelf(
                    SESSION_REASON,
                    ({ context }) => context.auth.user.id
                )
            )
            .effect(function* () {
                const configRepo = yield* ConfigRepoService
                return yield* configRepo.status()
            })
    }

    @Implement(configRepoContract.plan)
    plan() {
        return procedure(configRepoContract.plan)
            .use(requireAuth())
            .use(
                accessSelf(
                    SESSION_REASON,
                    ({ context }) => context.auth.user.id
                )
            )
            .effect(function* ({ input }) {
                const configRepo = yield* ConfigRepoService
                return yield* configRepo.plan(input.commit)
            })
    }

    @Implement(configRepoContract.apply)
    apply() {
        return procedure(configRepoContract.apply)
            .use(requireAuth())
            // The repository commit can change every project on the platform.
            .use(accessRequired(Settings.can('manage')))
            .effect(function* ({ input, context }) {
                const actor = assertOperator(context)
                const configRepo = yield* ConfigRepoService
                return yield* configRepo.apply({
                    commit: input.commit,
                    planHash: input.planHash,
                    actor,
                })
            })
    }

    @Implement(configRepoContract.rollback)
    rollback() {
        return procedure(configRepoContract.rollback)
            .use(requireAuth())
            // The repository commit can change every project on the platform.
            .use(accessRequired(Settings.can('manage')))
            .effect(function* ({ input, context }) {
                const actor = assertOperator(context)
                const configRepo = yield* ConfigRepoService
                return yield* configRepo.rollback({
                    toCommit: input.toCommit,
                    planHash: input.planHash,
                    actor,
                })
            })
    }

    @Implement(configRepoContract.drift)
    drift() {
        return procedure(configRepoContract.drift)
            .use(requireAuth())
            .use(
                accessSelf(
                    SESSION_REASON,
                    ({ context }) => context.auth.user.id
                )
            )
            .effect(function* ({ input }) {
                const configRepo = yield* ConfigRepoService
                return yield* configRepo.drift(input.commit)
            })
    }

    @Implement(configRepoContract.history)
    history() {
        return procedure(configRepoContract.history)
            .use(requireAuth())
            .use(
                accessSelf(
                    SESSION_REASON,
                    ({ context }) => context.auth.user.id
                )
            )
            .effect(function* ({ input }) {
                const configRepo = yield* ConfigRepoService
                return { revisions: yield* configRepo.history(input.limit) }
            })
    }

    @Implement(configRepoContract.revisions)
    revisions() {
        return procedure(configRepoContract.revisions)
            .use(requireAuth())
            .use(
                accessSelf(
                    REVISION_REASON,
                    ({ context }) => context.auth.user.id
                )
            )
            .effect(function* ({ input, context }) {
                const actor = actorFromContext(context)
                const configRepo = yield* ConfigRepoService
                return yield* configRepo.revisions(input, actor)
            })
    }

    @Implement(configRepoContract.diff)
    diff() {
        return procedure(configRepoContract.diff)
            .use(requireAuth())
            .use(
                accessSelf(
                    REVISION_REASON,
                    ({ context }) => context.auth.user.id
                )
            )
            .effect(function* ({ input, context }) {
                const actor = actorFromContext(context)
                const configRepo = yield* ConfigRepoService
                return yield* configRepo.diff(input, actor)
            })
    }

    @Implement(configRepoContract.restore)
    restore() {
        return procedure(configRepoContract.restore)
            .use(requireAuth())
            .use(
                accessSelf(
                    RESTORE_REASON,
                    ({ context }) => context.auth.user.id
                )
            )
            .effect(function* ({ input, context }) {
                const actor = actorFromContext(context)
                const configRepo = yield* ConfigRepoService
                return yield* configRepo.restore(input, actor)
            })
    }

    @Implement(configRepoContract.managed)
    managed() {
        return procedure(configRepoContract.managed)
            .use(requireAuth())
            .use(
                accessSelf(
                    SESSION_REASON,
                    ({ context }) => context.auth.user.id
                )
            )
            .effect(function* ({ input }) {
                const configRepo = yield* ConfigRepoService
                return yield* configRepo.managed(input)
            })
    }

    @Implement(configRepoContract.sync)
    sync() {
        return procedure(configRepoContract.sync)
            .use(requireAuth())
            // The repository commit can change every project on the platform.
            .use(accessRequired(Settings.can('manage')))
            .effect(function* ({ input, context }) {
                assertOperator(context)
                const configRepo = yield* ConfigRepoService
                return yield* configRepo.sync(input.branch)
            })
    }

    @Implement(configRepoContract.publishPreview)
    publishPreview() {
        return procedure(configRepoContract.publishPreview)
            .use(requireAuth())
            // Publishing writes the repository that describes every project.
            .use(accessRequired(Settings.can('manage')))
            .effect(function* ({ input, context }) {
                assertOperator(context)
                const configRepo = yield* ConfigRepoService
                return yield* configRepo.publishPreview(input)
            })
    }

    @Implement(configRepoContract.publish)
    publish() {
        return procedure(configRepoContract.publish)
            .use(requireAuth())
            // Publishing writes the repository that describes every project.
            .use(accessRequired(Settings.can('manage')))
            .effect(function* ({ input, context }) {
                const actor = assertOperator(context)
                const configRepo = yield* ConfigRepoService
                return yield* configRepo.publish(input, actor)
            })
    }
}
