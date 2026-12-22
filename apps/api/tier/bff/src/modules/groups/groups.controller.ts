import { Controller } from '@nestjs/common'
import { Implement } from '@orpc/nest'

import { bffContract } from '@deployer/bff-contracts'
import { accessDelegated, procedure } from '@deployer/nest-effect'
import { requireAuth } from '@deployer/shared/core/modules/auth/orpc/middlewares/middlewares'

import { ProjectReadsPort } from '@/clients/service-clients.clients.port'

import {
    promotionPolicyAuditFacts,
    recordGroupPromotionPolicyChange,
} from '../platform-audit/services/platform-audit.recorded-events'
import { ProjectsReadService } from '../projects/services/projects-read.service'

const DELEGATED =
    'the project service decides what this caller may see or change; the BFF forwards the credentials'

const contract = bffContract.groups

/** The tree of groups: the BFF forwards to the project service, which owns the rows. */
@Controller()
export class GroupsController {
    @Implement(contract.tree)
    tree() {
        return procedure(contract.tree)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* () {
                const projects = yield* ProjectReadsPort
                return yield* projects.effect.group.tree({})
            })
    }

    @Implement(contract.schema)
    schema() {
        return procedure(contract.schema)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* () {
                const projects = yield* ProjectReadsPort
                return yield* projects.effect.group.schema({})
            })
    }

    @Implement(contract.domains)
    domains() {
        return procedure(contract.domains)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ context, input }) {
                const projects = yield* ProjectReadsPort
                const reads = yield* ProjectsReadService
                const tree = yield* projects.effect.group.tree({})
                const byId = new Map(
                    tree.groups.map((group) => [group.id, group])
                )
                let group = byId.get(input.params.groupId)
                // `undefined` must exit; `undefined === null` is false, so an
                // optional chain would silently keep walking a missing group.
                // eslint-disable-next-line @typescript-eslint/prefer-optional-chain
                while (group !== undefined && group.projectId === null) {
                    group =
                        group.parentId === null
                            ? undefined
                            : byId.get(group.parentId)
                }
                // eslint-disable-next-line @typescript-eslint/prefer-optional-chain -- `undefined` is not a null project.
                if (group === undefined || group.projectId === null)
                    return { domains: [] }
                const detail = yield* reads.detail(
                    group.projectId,
                    context.auth.requireAuth().user.id
                )
                return { domains: detail.domains }
            })
    }

    @Implement(contract.sync)
    sync() {
        return procedure(contract.sync)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* () {
                const projects = yield* ProjectReadsPort
                return yield* projects.effect.group.sync({})
            })
    }

    @Implement(contract.save)
    apply() {
        return procedure(contract.save)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const projects = yield* ProjectReadsPort
                return yield* projects.effect.group.save(input)
            })
    }

    @Implement(contract.create)
    create() {
        return procedure(contract.create)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const projects = yield* ProjectReadsPort
                return yield* projects.effect.group.create(input)
            })
    }

    @Implement(contract.update)
    update() {
        return procedure(contract.update)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const projects = yield* ProjectReadsPort
                return yield* projects.effect.group.update({
                    params: input.params,
                    body: input.body,
                })
            })
    }

    @Implement(contract.remove)
    remove() {
        return procedure(contract.remove)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const projects = yield* ProjectReadsPort
                return yield* projects.effect.group.remove({
                    params: input.params,
                })
            })
    }

    @Implement(contract.setSetting)
    setSetting() {
        return procedure(contract.setSetting)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const projects = yield* ProjectReadsPort
                return yield* projects.effect.group.setSetting(input)
            })
    }

    @Implement(contract.resetSetting)
    resetSetting() {
        return procedure(contract.resetSetting)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const projects = yield* ProjectReadsPort
                return yield* projects.effect.group.resetSetting({
                    params: input.params,
                })
            })
    }

    @Implement(contract.declareEnvironment)
    declareEnvironment() {
        return procedure(contract.declareEnvironment)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const projects = yield* ProjectReadsPort
                return yield* projects.effect.group.declareEnvironment(input)
            })
    }

    @Implement(contract.updateEnvironment)
    updateEnvironment() {
        return procedure(contract.updateEnvironment)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const projects = yield* ProjectReadsPort
                return yield* projects.effect.group.updateEnvironment({
                    params: input.params,
                    body: input.body,
                })
            })
    }

    @Implement(contract.removeEnvironment)
    removeEnvironment() {
        return procedure(contract.removeEnvironment)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const projects = yield* ProjectReadsPort
                return yield* projects.effect.group.removeEnvironment({
                    params: input.params,
                })
            })
    }

    @Implement(contract.setBlueprint)
    setBlueprint() {
        return procedure(contract.setBlueprint)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const projects = yield* ProjectReadsPort
                return yield* projects.effect.group.setBlueprint(input)
            })
    }

    @Implement(contract.moveService)
    moveService() {
        return procedure(contract.moveService)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const projects = yield* ProjectReadsPort
                return yield* projects.effect.group.moveService(input)
            })
    }

    @Implement(contract.dependencies.list)
    dependenciesList() {
        return procedure(contract.dependencies.list)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const projects = yield* ProjectReadsPort
                return yield* projects.effect.group.dependencies.list({
                    params: { groupId: input.params.groupId },
                })
            })
    }

    @Implement(contract.dependencies.add)
    dependenciesAdd() {
        return procedure(contract.dependencies.add)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const projects = yield* ProjectReadsPort
                return yield* projects.effect.group.dependencies.add({
                    params: { groupId: input.params.groupId },
                    body: {
                        dependsOnGroupId: input.body.dependsOnGroupId,
                        dependsOnServiceId: input.body.dependsOnServiceId,
                        isRequired: input.body.isRequired,
                    },
                })
            })
    }

    @Implement(contract.dependencies.remove)
    dependenciesRemove() {
        return procedure(contract.dependencies.remove)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const projects = yield* ProjectReadsPort
                return yield* projects.effect.group.dependencies.remove({
                    params: {
                        groupId: input.params.groupId,
                        id: input.params.id,
                    },
                })
            })
    }

    @Implement(contract.dependencies.effective)
    dependenciesEffective() {
        return procedure(contract.dependencies.effective)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const projects = yield* ProjectReadsPort
                return yield* projects.effect.group.dependencies.effective({
                    params: { serviceId: input.params.serviceId },
                })
            })
    }

    @Implement(contract.settings.read)
    settingsRead() {
        return procedure(contract.settings.read)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const projects = yield* ProjectReadsPort
                return yield* projects.effect.group.settings.read({
                    params: { groupId: input.params.groupId },
                    ...(input.query?.envKind === undefined
                        ? {}
                        : { query: { envKind: input.query.envKind } }),
                })
            })
    }

    @Implement(contract.settings.patch)
    settingsPatch() {
        return procedure(contract.settings.patch)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ context, input }) {
                const projects = yield* ProjectReadsPort
                const result = yield* projects.effect.group.settings.patch({
                    params: { groupId: input.params.groupId },
                    body: {
                        set: input.body.set,
                        unset: input.body.unset,
                        enforced: input.body.enforced,
                        ...(input.body.envKind === undefined
                            ? {}
                            : { envKind: input.body.envKind }),
                        ...(input.body.expectedEtag === undefined
                            ? {}
                            : { expectedEtag: input.body.expectedEtag }),
                    },
                })
                if (
                    promotionPolicyAuditFacts(
                        input.body.set,
                        input.body.unset
                    ) !== null
                ) {
                    const { user } = context.auth.requireAuth()
                    yield* recordGroupPromotionPolicyChange({
                        groupId: input.params.groupId,
                        actorUserId: user.id,
                        actorLabel: user.name.trim() || user.email || user.id,
                        set: input.body.set,
                        unset: input.body.unset,
                        path: `/groups/${input.params.groupId}/settings`,
                    })
                }
                return result
            })
    }

    @Implement(contract.settings.explain)
    settingsExplain() {
        return procedure(contract.settings.explain)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const projects = yield* ProjectReadsPort
                return yield* projects.effect.group.settings.explain({
                    params: { groupId: input.params.groupId },
                    query: {
                        key: input.query.key,
                        ...(input.query.envKind === undefined
                            ? {}
                            : { envKind: input.query.envKind }),
                    },
                })
            })
    }

    @Implement(contract.settings.violations)
    settingsViolations() {
        return procedure(contract.settings.violations)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const projects = yield* ProjectReadsPort
                return yield* projects.effect.group.settings.violations({
                    params: { groupId: input.params.groupId },
                    ...(input.query?.envKind === undefined
                        ? {}
                        : { query: { envKind: input.query.envKind } }),
                })
            })
    }
}
