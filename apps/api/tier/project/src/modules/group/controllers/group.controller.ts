import { Controller } from '@nestjs/common'
import { Implement } from '@orpc/nest'
import { Effect } from 'effect'

import { accessSelf, procedure } from '@deployer/nest-effect'
import { groupContract } from '@deployer/project-contracts'
import { requireAuth } from '@deployer/shared/core/modules/auth/orpc/middlewares/middlewares'
import { actorFromContext } from '@deployer/shared/core/utils/actor.utils'

import { ProjectInvalid as GroupInvalid } from '../../project/domain/project/project.errors'
import { GroupStore } from '../repositories/group.repository'
import { GroupDependenciesService } from '../services/group-dependencies.service'
import { GroupSettingsService } from '../services/group-settings/group-settings.service'
import { getSettingsSchema } from '../settings-schema/settings-schema.service'

const DELEGATED =
    'the group store filters every row by its owner; the call only ever names the caller own account'

/**
 * The tree of groups and services.
 *
 * Reads resolve the whole tree in one call: the browser's resolver needs groups, settings,
 * environments and blueprints together to show an effective value and its provenance.
 */
@Controller()
export class GroupController {
    @Implement(groupContract.tree)
    tree() {
        return procedure(groupContract.tree)
            .use(requireAuth())
            .use(accessSelf(DELEGATED, ({ context }) => context.auth.user.id))
            .effect(function* ({ context }) {
                const store = yield* GroupStore
                return yield* store.sync(actorFromContext(context).userId)
            })
    }

    /** The settings schema is the same for everyone; it reads no row, so the declaration only names the caller. */
    @Implement(groupContract.schema)
    schema() {
        return procedure(groupContract.schema)
            .use(requireAuth())
            .use(accessSelf(DELEGATED, ({ context }) => context.auth.user.id))
            .effect(function* () {
                return yield* Effect.sync(getSettingsSchema)
            })
    }

    @Implement(groupContract.sync)
    sync() {
        return procedure(groupContract.sync)
            .use(requireAuth())
            .use(accessSelf(DELEGATED, ({ context }) => context.auth.user.id))
            .effect(function* ({ context }) {
                const store = yield* GroupStore
                return yield* store.sync(actorFromContext(context).userId)
            })
    }

    @Implement(groupContract.save)
    apply() {
        return procedure(groupContract.save)
            .use(requireAuth())
            .use(accessSelf(DELEGATED, ({ context }) => context.auth.user.id))
            .effect(function* ({ context, input }) {
                const store = yield* GroupStore
                return yield* store.apply(
                    actorFromContext(context).userId,
                    input
                )
            })
    }

    @Implement(groupContract.create)
    create() {
        return procedure(groupContract.create)
            .use(requireAuth())
            .use(accessSelf(DELEGATED, ({ context }) => context.auth.user.id))
            .effect(function* ({ context, input }) {
                const store = yield* GroupStore
                return yield* store.create(
                    actorFromContext(context).userId,
                    input
                )
            })
    }

    @Implement(groupContract.update)
    update() {
        return procedure(groupContract.update)
            .use(requireAuth())
            .use(accessSelf(DELEGATED, ({ context }) => context.auth.user.id))
            .effect(function* ({ context, input }) {
                const store = yield* GroupStore
                return yield* store.update(
                    actorFromContext(context).userId,
                    input.params.groupId,
                    input.body ?? {}
                )
            })
    }

    @Implement(groupContract.remove)
    remove() {
        return procedure(groupContract.remove)
            .use(requireAuth())
            .use(accessSelf(DELEGATED, ({ context }) => context.auth.user.id))
            .effect(function* ({ context, input }) {
                const store = yield* GroupStore
                return yield* store.remove(
                    actorFromContext(context).userId,
                    input.params.groupId
                )
            })
    }

    @Implement(groupContract.setSetting)
    setSetting() {
        return procedure(groupContract.setSetting)
            .use(requireAuth())
            .use(accessSelf(DELEGATED, ({ context }) => context.auth.user.id))
            .effect(function* ({ context, input }) {
                const store = yield* GroupStore
                return yield* store.setSetting(
                    actorFromContext(context).userId,
                    input
                )
            })
    }

    @Implement(groupContract.resetSetting)
    resetSetting() {
        return procedure(groupContract.resetSetting)
            .use(requireAuth())
            .use(accessSelf(DELEGATED, ({ context }) => context.auth.user.id))
            .effect(function* ({ context, input }) {
                const store = yield* GroupStore
                return yield* store.resetSetting(
                    actorFromContext(context).userId,
                    input.params.settingId
                )
            })
    }

    @Implement(groupContract.declareEnvironment)
    declareEnvironment() {
        return procedure(groupContract.declareEnvironment)
            .use(requireAuth())
            .use(accessSelf(DELEGATED, ({ context }) => context.auth.user.id))
            .effect(function* ({ context, input }) {
                const store = yield* GroupStore
                return yield* store.declareEnvironment(
                    actorFromContext(context).userId,
                    input
                )
            })
    }

    @Implement(groupContract.updateEnvironment)
    updateEnvironment() {
        return procedure(groupContract.updateEnvironment)
            .use(requireAuth())
            .use(accessSelf(DELEGATED, ({ context }) => context.auth.user.id))
            .effect(function* ({ context, input }) {
                const store = yield* GroupStore
                return yield* store.updateEnvironment(
                    actorFromContext(context).userId,
                    input.params.environmentId,
                    input.body
                )
            })
    }

    @Implement(groupContract.removeEnvironment)
    removeEnvironment() {
        return procedure(groupContract.removeEnvironment)
            .use(requireAuth())
            .use(accessSelf(DELEGATED, ({ context }) => context.auth.user.id))
            .effect(function* ({ context, input }) {
                const store = yield* GroupStore
                return yield* store.removeEnvironment(
                    actorFromContext(context).userId,
                    input.params.environmentId
                )
            })
    }

    @Implement(groupContract.setBlueprint)
    setBlueprint() {
        return procedure(groupContract.setBlueprint)
            .use(requireAuth())
            .use(accessSelf(DELEGATED, ({ context }) => context.auth.user.id))
            .effect(function* ({ context, input }) {
                const store = yield* GroupStore
                return yield* store.setBlueprint(
                    actorFromContext(context).userId,
                    input
                )
            })
    }

    @Implement(groupContract.moveService)
    moveService() {
        return procedure(groupContract.moveService)
            .use(requireAuth())
            .use(accessSelf(DELEGATED, ({ context }) => context.auth.user.id))
            .effect(function* ({ context, input }) {
                const store = yield* GroupStore
                return yield* store.moveService(
                    actorFromContext(context).userId,
                    input.serviceId,
                    input.groupId
                )
            })
    }

    // ========================================
    // DEPENDENCIES
    // ========================================

    @Implement(groupContract.dependencies.list)
    dependenciesList() {
        return procedure(groupContract.dependencies.list)
            .use(requireAuth())
            .use(accessSelf(DELEGATED, ({ context }) => context.auth.user.id))
            .effect(function* ({ input, context }) {
                const dependencies = yield* GroupDependenciesService
                return yield* dependencies.list(
                    actorFromContext(context).userId,
                    input.params.groupId
                )
            })
    }

    @Implement(groupContract.dependencies.add)
    dependenciesAdd() {
        return procedure(groupContract.dependencies.add)
            .use(requireAuth())
            .use(accessSelf(DELEGATED, ({ context }) => context.auth.user.id))
            .effect(function* ({ input, context }) {
                const dependencies = yield* GroupDependenciesService
                return yield* dependencies.add(
                    actorFromContext(context).userId,
                    input.params.groupId,
                    {
                        dependsOnGroupId: input.body.dependsOnGroupId ?? null,
                        dependsOnServiceId:
                            input.body.dependsOnServiceId ?? null,
                        isRequired: input.body.isRequired,
                    }
                )
            })
    }

    @Implement(groupContract.dependencies.remove)
    dependenciesRemove() {
        return procedure(groupContract.dependencies.remove)
            .use(requireAuth())
            .use(accessSelf(DELEGATED, ({ context }) => context.auth.user.id))
            .effect(function* ({ input, context }) {
                const dependencies = yield* GroupDependenciesService
                const removed = yield* dependencies.remove(
                    actorFromContext(context).userId,
                    input.params.groupId,
                    input.params.id
                )
                return { removed }
            })
    }

    @Implement(groupContract.dependencies.effective)
    dependenciesEffective() {
        return procedure(groupContract.dependencies.effective)
            .use(requireAuth())
            .use(accessSelf(DELEGATED, ({ context }) => context.auth.user.id))
            .effect(function* ({ input, context }) {
                const dependencies = yield* GroupDependenciesService
                const effective = yield* dependencies.effective(
                    actorFromContext(context).userId,
                    input.params.serviceId
                )
                if (effective === null) {
                    return yield* Effect.fail(
                        new GroupInvalid({
                            reason: `Service '${input.params.serviceId}' was not found`,
                        })
                    )
                }
                return effective
            })
    }

    // ========================================
    // SETTINGS
    // ========================================

    @Implement(groupContract.settings.read)
    settingsRead() {
        return procedure(groupContract.settings.read)
            .use(requireAuth())
            .use(accessSelf(DELEGATED, ({ context }) => context.auth.user.id))
            .effect(function* ({ input, context }) {
                const settings = yield* GroupSettingsService
                return yield* settings.read(
                    actorFromContext(context).userId,
                    input.params.groupId,
                    input.query?.envKind ?? null
                )
            })
    }

    @Implement(groupContract.settings.patch)
    settingsPatch() {
        return procedure(groupContract.settings.patch)
            .use(requireAuth())
            .use(accessSelf(DELEGATED, ({ context }) => context.auth.user.id))
            .effect(function* ({ input, context }) {
                const settings = yield* GroupSettingsService
                return yield* settings.patch(
                    actorFromContext(context).userId,
                    input.params.groupId,
                    {
                        set: input.body.set,
                        unset: input.body.unset,
                        enforced: input.body.enforced,
                        ...(input.body.envKind === undefined
                            ? {}
                            : { envKind: input.body.envKind }),
                        ...(input.body.expectedEtag === undefined
                            ? {}
                            : { expectedEtag: input.body.expectedEtag }),
                    }
                )
            })
    }

    @Implement(groupContract.settings.explain)
    settingsExplain() {
        return procedure(groupContract.settings.explain)
            .use(requireAuth())
            .use(accessSelf(DELEGATED, ({ context }) => context.auth.user.id))
            .effect(function* ({ input, context }) {
                const settings = yield* GroupSettingsService
                return yield* settings.explain(
                    actorFromContext(context).userId,
                    input.params.groupId,
                    input.query.key,
                    input.query.envKind ?? null
                )
            })
    }

    @Implement(groupContract.settings.violations)
    settingsViolations() {
        return procedure(groupContract.settings.violations)
            .use(requireAuth())
            .use(accessSelf(DELEGATED, ({ context }) => context.auth.user.id))
            .effect(function* ({ input, context }) {
                const settings = yield* GroupSettingsService
                return yield* settings.violations(
                    actorFromContext(context).userId,
                    input.params.groupId,
                    input.query?.envKind ?? null
                )
            })
    }
}
