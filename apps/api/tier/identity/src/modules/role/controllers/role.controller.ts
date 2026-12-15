import { Controller } from '@nestjs/common'
import { Implement } from '@orpc/nest'

import {
    roleAssignmentCreateContract,
    roleAssignmentDeleteContract,
    roleAssignmentsListContract,
    roleCreateContract,
    roleDecisionsContract,
    roleDeleteContract,
    roleEffectiveContract,
    roleEffectiveExplainContract,
    roleEffectiveSimulateContract,
    roleListContract,
    roleTemplateDiffContract,
    roleTemplatesListContract,
    roleUpdateContract,
} from '@deployer/identity-contracts'
import { accessRequired, procedure } from '@deployer/nest-effect'
import { requireAuth } from '@deployer/shared/core/modules/auth/orpc/middlewares/middlewares'

import { Role } from '../access/role.resource'
import { RoleService } from '../role.service'

/** The role catalogue's read surface; `role:read` is enforced in the service. */
@Controller()
export class RoleController {
    @Implement(roleListContract)
    list() {
        return procedure(roleListContract)
            .use(requireAuth())
            .use(accessRequired(Role.can('read')))
            .effect(function* ({ input }) {
                const roles = yield* RoleService
                const data = yield* roles.list(input.query?.scope)
                return { data }
            })
    }

    @Implement(roleCreateContract)
    create() {
        return procedure(roleCreateContract)
            .use(requireAuth())
            .use(accessRequired(Role.can('write')))
            .effect(function* ({ input }) {
                const roles = yield* RoleService
                const created = yield* roles.create({
                    name: input.name,
                    scope: input.scope,
                    resourceId: input.resourceId,
                    rank: input.rank,
                    label: input.label,
                    description: input.description,
                    color: null,
                    permissions: input.permissions,
                    template: input.template,
                })
                return created
            })
    }

    @Implement(roleUpdateContract)
    update() {
        return procedure(roleUpdateContract)
            .use(requireAuth())
            .use(accessRequired(Role.can('write')))
            .effect(function* ({ input }) {
                const roles = yield* RoleService
                return yield* roles.update(input.params.id, input.body ?? {})
            })
    }

    @Implement(roleDeleteContract)
    delete() {
        return procedure(roleDeleteContract)
            .use(requireAuth())
            .use(accessRequired(Role.can('write')))
            .effect(function* ({ input }) {
                const roles = yield* RoleService
                yield* roles.remove(input.params.id)
                return { deleted: true as const }
            })
    }

    @Implement(roleAssignmentsListContract)
    assignments() {
        return procedure(roleAssignmentsListContract)
            .use(requireAuth())
            .use(accessRequired(Role.can('read')))
            .effect(function* ({ input }) {
                const roles = yield* RoleService
                const data = yield* roles.assignments(input.query ?? {})
                return { data }
            })
    }

    @Implement(roleAssignmentCreateContract)
    assign() {
        return procedure(roleAssignmentCreateContract)
            .use(requireAuth())
            .use(accessRequired(Role.can('assign')))
            .effect(function* ({ input }) {
                const roles = yield* RoleService
                return yield* roles.assign(input)
            })
    }

    @Implement(roleAssignmentDeleteContract)
    unassign() {
        return procedure(roleAssignmentDeleteContract)
            .use(requireAuth())
            .use(accessRequired(Role.can('assign')))
            .effect(function* ({ input }) {
                const roles = yield* RoleService
                yield* roles.unassign(input.params.id)
                return { revoked: true as const }
            })
    }

    @Implement(roleEffectiveContract)
    effective() {
        return procedure(roleEffectiveContract)
            .use(requireAuth())
            .use(accessRequired(Role.can('read')))
            .effect(function* ({ input }) {
                const roles = yield* RoleService
                return yield* roles.effective({
                    subjectId: input.query.subjectId,
                    scope: input.query.scope,
                    scopeId: input.query.scopeId ?? null,
                })
            })
    }

    @Implement(roleTemplatesListContract)
    templates() {
        return procedure(roleTemplatesListContract)
            .use(requireAuth())
            .use(accessRequired(Role.can('read')))
            .effect(function* ({ input }) {
                const roles = yield* RoleService
                const templates = yield* roles.templates(input.query?.scope)
                return { templates }
            })
    }

    @Implement(roleTemplateDiffContract)
    templateDiff() {
        return procedure(roleTemplateDiffContract)
            .use(requireAuth())
            .use(accessRequired(Role.can('read')))
            .effect(function* ({ input }) {
                const roles = yield* RoleService
                return yield* roles.templateDiff(
                    input.params.slug,
                    input.query?.roleId ?? null
                )
            })
    }

    @Implement(roleEffectiveExplainContract)
    explain() {
        return procedure(roleEffectiveExplainContract)
            .use(requireAuth())
            .use(accessRequired(Role.can('read')))
            .effect(function* ({ input }) {
                const roles = yield* RoleService
                return yield* roles.effectiveExplain({
                    subjectId: input.query.subjectId,
                    scope: input.query.scope,
                    scopeId: input.query.scopeId ?? null,
                    permission: input.query.permission ?? null,
                    requestIp: input.query.requestIp ?? null,
                    requestEnvironmentKind:
                        input.query.requestEnvironmentKind ?? null,
                })
            })
    }

    @Implement(roleEffectiveSimulateContract)
    simulate() {
        return procedure(roleEffectiveSimulateContract)
            .use(requireAuth())
            .use(accessRequired(Role.can('read')))
            .effect(function* ({ input }) {
                const roles = yield* RoleService
                return yield* roles.simulate({
                    subjectId: input.subjectId,
                    scope: input.scope,
                    scopeId: input.scopeId,
                    change: input.change,
                    requestIp: input.requestIp ?? null,
                    requestEnvironmentKind:
                        input.requestEnvironmentKind ?? null,
                })
            })
    }

    @Implement(roleDecisionsContract)
    decisions() {
        return procedure(roleDecisionsContract)
            .use(requireAuth())
            .use(accessRequired(Role.can('read')))
            .effect(function* ({ input }) {
                const roles = yield* RoleService
                return yield* roles.decisions(input.query.limit)
            })
    }
}
