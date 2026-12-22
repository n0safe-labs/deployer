import { Controller } from '@nestjs/common'
import { Implement } from '@orpc/nest'

import { accessDeferred, procedure } from '@deployer/nest-effect'
import { configRepoContract } from '@deployer/project-contracts/modules/config-repo/index'
import { requireAuth } from '@deployer/shared/core/modules/auth/orpc/middlewares/middlewares'
import {
    actorFromContext,
    isPlatformAdmin,
} from '@deployer/shared/core/utils/actor.utils'

import { ConfigRepoForbidden } from '../domain/config-repo.errors'
import { ConfigRepoConnectionsService } from '../services/config-repo-connections.service'
import { ConfigRepoService } from '../services/config-repo.service'

const DEFERRED =
    'the config repository is platform-wide: there is no project id to check a grant on, and every write is refused for a non-operator in the handler'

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
 * rollback, sync) are operator work: a repository commit can change every
 * project on the platform, so it is not a per-project permission.
 */
@Controller()
export class ConfigRepoController {
    @Implement(configRepoContract.status)
    status() {
        return procedure(configRepoContract.status)
            .use(requireAuth())
            .use(accessDeferred(DEFERRED))
            .effect(function* () {
                const configRepo = yield* ConfigRepoService
                return yield* configRepo.status()
            })
    }

    @Implement(configRepoContract.plan)
    plan() {
        return procedure(configRepoContract.plan)
            .use(requireAuth())
            .use(accessDeferred(DEFERRED))
            .effect(function* ({ input }) {
                const configRepo = yield* ConfigRepoService
                return yield* configRepo.plan(input.commit)
            })
    }

    @Implement(configRepoContract.apply)
    apply() {
        return procedure(configRepoContract.apply)
            .use(requireAuth())
            .use(accessDeferred(DEFERRED))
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
            .use(accessDeferred(DEFERRED))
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
            .use(accessDeferred(DEFERRED))
            .effect(function* ({ input }) {
                const configRepo = yield* ConfigRepoService
                return yield* configRepo.drift(input.commit)
            })
    }

    @Implement(configRepoContract.history)
    history() {
        return procedure(configRepoContract.history)
            .use(requireAuth())
            .use(accessDeferred(DEFERRED))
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
                accessDeferred(
                    'the revision ledger is per-resource and the handler proves membership on the owning project'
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
                accessDeferred(
                    'the revision ledger is per-resource and the handler proves membership on the owning project'
                )
            )
            .effect(function* ({ input, context }) {
                const actor = actorFromContext(context)
                const configRepo = yield* ConfigRepoService
                return yield* configRepo.diff(input, actor)
            })
    }

    @Implement(configRepoContract.restorePreview)
    restorePreview() {
        return procedure(configRepoContract.restorePreview)
            .use(requireAuth())
            .use(
                accessDeferred(
                    'a restore preview is part of a config write; the handler requires admin on the owning project and writes nothing'
                )
            )
            .effect(function* ({ input, context }) {
                const actor = actorFromContext(context)
                const configRepo = yield* ConfigRepoService
                return yield* configRepo.restorePreview(input, actor)
            })
    }

    @Implement(configRepoContract.restore)
    restore() {
        return procedure(configRepoContract.restore)
            .use(requireAuth())
            .use(
                accessDeferred(
                    'a restore is a config write; the handler requires admin on the owning project and appends a new revision'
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
            .use(accessDeferred(DEFERRED))
            .effect(function* ({ input }) {
                const configRepo = yield* ConfigRepoService
                return yield* configRepo.managed(input)
            })
    }

    @Implement(configRepoContract.sync)
    sync() {
        return procedure(configRepoContract.sync)
            .use(requireAuth())
            .use(accessDeferred(DEFERRED))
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
            .use(accessDeferred(DEFERRED))
            .effect(function* ({ input, context }) {
                assertOperator(context)
                const configRepo = yield* ConfigRepoService
                return yield* configRepo.publishPreview(input)
            })
    }

    @Implement(configRepoContract.connections)
    connections() {
        return procedure(configRepoContract.connections)
            .use(requireAuth())
            .use(accessDeferred(DEFERRED))
            .effect(function* () {
                const connections = yield* ConfigRepoConnectionsService
                return yield* connections.list()
            })
    }

    @Implement(configRepoContract.connect)
    connect() {
        return procedure(configRepoContract.connect)
            .use(requireAuth())
            .use(accessDeferred(DEFERRED))
            .effect(function* ({ input, context }) {
                const actor = assertOperator(context)
                const connections = yield* ConfigRepoConnectionsService
                return yield* connections.connect(input, actor)
            })
    }

    @Implement(configRepoContract.disconnect)
    disconnect() {
        return procedure(configRepoContract.disconnect)
            .use(requireAuth())
            .use(accessDeferred(DEFERRED))
            .effect(function* ({ input, context }) {
                const actor = assertOperator(context)
                const connections = yield* ConfigRepoConnectionsService
                return yield* connections.disconnect(input, actor)
            })
    }

    @Implement(configRepoContract.publish)
    publish() {
        return procedure(configRepoContract.publish)
            .use(requireAuth())
            .use(accessDeferred(DEFERRED))
            .effect(function* ({ input, context }) {
                const actor = assertOperator(context)
                const configRepo = yield* ConfigRepoService
                return yield* configRepo.publish(input, actor)
            })
    }
}
