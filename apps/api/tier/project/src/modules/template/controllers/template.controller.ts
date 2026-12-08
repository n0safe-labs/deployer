import { Controller } from '@nestjs/common'
import { Implement } from '@orpc/nest'

import { templateContract } from '@deployer/project-contracts/modules/template/index'
import {
    accessRequired,
    accessSelf,
    defineResource,
    procedure,
} from '@deployer/nest-effect'
import { requireAuth } from '@deployer/shared/core/modules/auth/orpc/middlewares'

import { ProjectForbidden } from '@/modules/project/domain/project.errors'

import {
    actorFromContext,
    isPlatformAdmin,
} from '@project/core/utils/actor.utils'

import { TemplateService } from '../services/template.service'

/**
 * The template surface (FEAT-001), served by the project service and delegated
 * by the BFF.
 *
 * Reads need a session. Writes to the catalogue are platform-operator work, so
 * they are refused for a non-operator; the install checks access on the target
 * project (or makes the caller its owner). Rules live in the service; this
 * class only binds contracts and maps the one check that is about the ACTOR.
 */
/**
 * The template catalogue is GLOBAL: a row carries no project id, so there is no scope to resolve a permission on. Reads
 * and installs therefore declare the session (`accessSelf`), and the service keeps the real check -- `assertOperator`
 * for the catalogue writes, project membership on the install target. `settings:manage` is exactly that admin gate
 * (`isPlatformAdmin`), so it names the same callers rather than a wider set.
 */
const SESSION_REASON =
    'the catalogue is global and carries no project scope; the call is the caller own session and exposes no other account record'

const INSTALL_REASON =
    'the service checks project membership on the install target, or creates the project for the caller'

const Settings = defineResource('settings', { scope: 'platform' })

function assertOperator(context: Parameters<typeof actorFromContext>[0]) {
    const actor = actorFromContext(context)
    if (!isPlatformAdmin(actor.role)) {
        throw new ProjectForbidden({
            reason: 'Only a platform operator may change the template catalogue',
        })
    }
    return actor
}

@Controller()
export class TemplateController {
    @Implement(templateContract.list)
    list() {
        return procedure(templateContract.list)
            .use(requireAuth())
            .use(
                accessSelf(
                    SESSION_REASON,
                    ({ context }) => context.auth.user.id
                )
            )
            .effect(function* ({ input }) {
                const templates = yield* TemplateService
                return yield* templates.listTemplates(input.query)
            })
    }

    @Implement(templateContract.findById)
    findById() {
        return procedure(templateContract.findById)
            .use(requireAuth())
            .use(
                accessSelf(
                    SESSION_REASON,
                    ({ context }) => context.auth.user.id
                )
            )
            .effect(function* ({ input }) {
                const templates = yield* TemplateService
                return yield* templates.getTemplateById(input.params.id)
            })
    }

    @Implement(templateContract.create)
    create() {
        return (
            procedure(templateContract.create)
                .use(requireAuth())
                // The catalogue writes are platform-admin work (`assertOperator`).
                .use(accessRequired(Settings.can('manage')))
                .effect(function* ({ input, context }) {
                    const actor = assertOperator(context)
                    const templates = yield* TemplateService
                    const created = yield* templates.createTemplate(
                        input,
                        actor.userId
                    )
                    return { status: 201 as const, body: created }
                })
        )
    }

    @Implement(templateContract.update)
    update() {
        return (
            procedure(templateContract.update)
                .use(requireAuth())
                // The catalogue writes are platform-admin work (`assertOperator`).
                .use(accessRequired(Settings.can('manage')))
                .effect(function* ({ input, context }) {
                    assertOperator(context)
                    const templates = yield* TemplateService
                    return yield* templates.updateTemplate(input.id, input)
                })
        )
    }

    @Implement(templateContract.delete)
    delete() {
        return (
            procedure(templateContract.delete)
                .use(requireAuth())
                // The catalogue writes are platform-admin work (`assertOperator`).
                .use(accessRequired(Settings.can('manage')))
                .effect(function* ({ input, context }) {
                    assertOperator(context)
                    const templates = yield* TemplateService
                    yield* templates.deleteTemplate(input.params.id)
                    return { success: true, message: 'Template deleted' }
                })
        )
    }

    @Implement(templateContract.getCompatibilityMatrix)
    getCompatibilityMatrix() {
        return procedure(templateContract.getCompatibilityMatrix)
            .use(requireAuth())
            .use(
                accessSelf(
                    SESSION_REASON,
                    ({ context }) => context.auth.user.id
                )
            )
            .effect(function* () {
                const templates = yield* TemplateService
                return yield* templates.getCompatibilityMatrix()
            })
    }

    @Implement(templateContract.validateCompatibility)
    validateCompatibility() {
        return procedure(templateContract.validateCompatibility)
            .use(requireAuth())
            .use(
                accessSelf(
                    SESSION_REASON,
                    ({ context }) => context.auth.user.id
                )
            )
            .effect(function* ({ input }) {
                const templates = yield* TemplateService
                return yield* templates.validateCompatibility(input)
            })
    }

    @Implement(templateContract.validate)
    validate() {
        return procedure(templateContract.validate)
            .use(requireAuth())
            .use(
                accessSelf(
                    SESSION_REASON,
                    ({ context }) => context.auth.user.id
                )
            )
            .effect(function* ({ input }) {
                const templates = yield* TemplateService
                return templates.validate(input.template)
            })
    }

    @Implement(templateContract.validateStructural)
    validateStructural() {
        return procedure(templateContract.validateStructural)
            .use(requireAuth())
            .use(
                accessSelf(
                    SESSION_REASON,
                    ({ context }) => context.auth.user.id
                )
            )
            .effect(function* ({ input }) {
                const templates = yield* TemplateService
                return templates.validateStructural(input.template)
            })
    }

    @Implement(templateContract.validateSemantic)
    validateSemantic() {
        return procedure(templateContract.validateSemantic)
            .use(requireAuth())
            .use(
                accessSelf(
                    SESSION_REASON,
                    ({ context }) => context.auth.user.id
                )
            )
            .effect(function* ({ input }) {
                const templates = yield* TemplateService
                return templates.validateSemantic(input.template)
            })
    }

    @Implement(templateContract.validateSet)
    validateSet() {
        return procedure(templateContract.validateSet)
            .use(requireAuth())
            .use(
                accessSelf(
                    SESSION_REASON,
                    ({ context }) => context.auth.user.id
                )
            )
            .effect(function* ({ input }) {
                const templates = yield* TemplateService
                return templates.validateSet(input)
            })
    }

    @Implement(templateContract.resolve)
    resolve() {
        return procedure(templateContract.resolve)
            .use(requireAuth())
            .use(
                accessSelf(
                    SESSION_REASON,
                    ({ context }) => context.auth.user.id
                )
            )
            .effect(function* ({ input }) {
                const templates = yield* TemplateService
                return yield* templates.resolve(input)
            })
    }

    @Implement(templateContract.resolveSet)
    resolveSet() {
        return procedure(templateContract.resolveSet)
            .use(requireAuth())
            .use(
                accessSelf(
                    SESSION_REASON,
                    ({ context }) => context.auth.user.id
                )
            )
            .effect(function* ({ input }) {
                const templates = yield* TemplateService
                return yield* templates.resolveSet(input)
            })
    }

    @Implement(templateContract.listVersionMigrations)
    listVersionMigrations() {
        return procedure(templateContract.listVersionMigrations)
            .use(requireAuth())
            .use(
                accessSelf(
                    SESSION_REASON,
                    ({ context }) => context.auth.user.id
                )
            )
            .effect(function* ({ input }) {
                const templates = yield* TemplateService
                return templates.listVersionMigrations(input.query ?? {})
            })
    }

    @Implement(templateContract.previewVersionMigration)
    previewVersionMigration() {
        return procedure(templateContract.previewVersionMigration)
            .use(requireAuth())
            .use(
                accessSelf(
                    SESSION_REASON,
                    ({ context }) => context.auth.user.id
                )
            )
            .effect(function* ({ input }) {
                const templates = yield* TemplateService
                return yield* templates.previewVersionMigration(input)
            })
    }

    @Implement(templateContract.applyVersionMigration)
    applyVersionMigration() {
        return (
            procedure(templateContract.applyVersionMigration)
                .use(requireAuth())
                // The catalogue writes are platform-admin work (`assertOperator`).
                .use(accessRequired(Settings.can('manage')))
                .effect(function* ({ input, context }) {
                    assertOperator(context)
                    const templates = yield* TemplateService
                    return yield* templates.applyVersionMigration(input)
                })
        )
    }

    @Implement(templateContract.install)
    install() {
        return (
            procedure(templateContract.install)
                .use(requireAuth())
                // The target project is the scope, and only the service can resolve it.
                .use(
                    accessSelf(
                        INSTALL_REASON,
                        ({ context }) => context.auth.user.id
                    )
                )
                .effect(function* ({ input, context }) {
                    const actor = actorFromContext(context)
                    const templates = yield* TemplateService
                    return yield* templates.install(input, actor.userId)
                })
        )
    }

    @Implement(templateContract.listInstallations)
    listInstallations() {
        return procedure(templateContract.listInstallations)
            .use(requireAuth())
            .use(
                accessSelf(
                    SESSION_REASON,
                    ({ context }) => context.auth.user.id
                )
            )
            .effect(function* ({ input }) {
                const templates = yield* TemplateService
                return yield* templates.listInstallations(input.query ?? {})
            })
    }
}
