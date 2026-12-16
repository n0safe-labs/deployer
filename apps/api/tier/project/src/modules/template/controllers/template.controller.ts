import { Controller } from '@nestjs/common'
import { Implement } from '@orpc/nest'

import {
    accessRequired,
    accessSelf,
    defineResource,
    procedure,
} from '@deployer/nest-effect'
import { templateContract } from '@deployer/project-contracts/modules/template/index'
import { requireAuth } from '@deployer/shared/core/modules/auth/orpc/middlewares/middlewares'

import { ProjectForbidden } from '@/modules/project/domain/project/project.errors'

import {
    actorFromContext,
    isPlatformAdmin,
} from '@deployer/shared/core/utils/actor.utils'

import { TemplateRegistryService } from '../services/template-registry/template-registry.service'
import { TemplateService } from '../services/template/template.service'

import type { Middleware } from '@orpc/server'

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

/**
 * `accessRequired` types the platform requirement's input as an object, while an
 * inputless list procedure carries `Record<string, never> | undefined`. Re-type
 * only the input so the middleware's context (and therefore `context.auth`)
 * stays intact; the runtime middleware is unchanged.
 */
type InputlessMiddleware<M> =
    M extends Middleware<
        infer TContextIn,
        infer TContextOut,
        infer _TInput,
        infer TOutput,
        infer TErrorMap
    >
        ? Middleware<
              TContextIn,
              TContextOut,
              Record<string, never> | undefined,
              TOutput,
              TErrorMap
          >
        : never

function inputless<M>(middleware: M): InputlessMiddleware<M> {
    return middleware as unknown as InputlessMiddleware<M>
}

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

    // ── STATIC GETS BEFORE `/:id` ─────────────────────────────────────────────
    // Registration order matters for one-segment GETs: `/version-migrations` and
    // `/installations` must be declared before `findById` (`/:id`), or the
    // parameter route shadows them. Multi-segment paths (`/:id/versions`,
    // `/registry/manifests`) cannot collide.

    @Implement(templateContract.browseCatalogue)
    browseCatalogue() {
        return procedure(templateContract.browseCatalogue)
            .use(requireAuth())
            .use(
                accessSelf(
                    SESSION_REASON,
                    ({ context }) => context.auth.user.id
                )
            )
            .effect(function* ({ input }) {
                const templates = yield* TemplateService
                return yield* templates.browseCatalogue(input.query ?? {})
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

    /**
     * `/:id` is registered AFTER every static one-segment GET so it cannot
     * shadow `/version-migrations` or `/installations`.
     */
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

    @Implement(templateContract.versionView)
    versionView() {
        return procedure(templateContract.versionView)
            .use(requireAuth())
            .use(
                accessSelf(
                    SESSION_REASON,
                    ({ context }) => context.auth.user.id
                )
            )
            .effect(function* ({ input }) {
                const templates = yield* TemplateService
                return yield* templates.versionView(input)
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

    @Implement(templateContract.listRegistryManifests)
    listRegistryManifests() {
        return (
            procedure(templateContract.listRegistryManifests)
                .use(requireAuth())
                // Registry sources configure every project; only an operator may read
                // the policy and the imported sources.
                //
                // The list contract has no input, while accessRequired's default
                // platform requirement is typed for an input object; `inputless`
                // re-types only that input, so the gate and the declaration stay.
                .use(inputless(accessRequired(Settings.can('manage'))))
                .effect(function* ({ context }) {
                    assertOperator(context)
                    const registry = yield* TemplateRegistryService
                    return yield* registry.listManifests()
                })
        )
    }

    @Implement(templateContract.validateParameters)
    validateParameters() {
        return procedure(templateContract.validateParameters)
            .use(requireAuth())
            .use(
                accessSelf(
                    SESSION_REASON,
                    ({ context }) => context.auth.user.id
                )
            )
            .effect(function* ({ input }) {
                const templates = yield* TemplateService
                return yield* templates.validateParameters(input)
            })
    }

    @Implement(templateContract.getVerification)
    getVerification() {
        return procedure(templateContract.getVerification)
            .use(requireAuth())
            .use(
                accessSelf(
                    SESSION_REASON,
                    ({ context }) => context.auth.user.id
                )
            )
            .effect(function* ({ input }) {
                const templates = yield* TemplateService
                return yield* templates.getVerification(input)
            })
    }

    @Implement(templateContract.runVerification)
    runVerification() {
        return (
            procedure(templateContract.runVerification)
                .use(requireAuth())
                // Recording a verification is catalogue-operator work: like
                // `create`, the platform requirement plus `assertOperator`.
                .use(accessRequired(Settings.can('manage')))
                .effect(function* ({ input, context }) {
                    const actor = assertOperator(context)
                    const templates = yield* TemplateService
                    return yield* templates.runVerification(
                        input.templateId,
                        input.version,
                        actor.userId,
                        {
                            mode: input.mode,
                            ...(input.serviceId === undefined
                                ? {}
                                : { serviceId: input.serviceId }),
                            ...(input.environment === undefined
                                ? {}
                                : { environment: input.environment }),
                        }
                    )
                })
        )
    }

    @Implement(templateContract.importRegistryManifest)
    importRegistryManifest() {
        return procedure(templateContract.importRegistryManifest)
            .use(requireAuth())
            .use(accessRequired(Settings.can('manage')))
            .effect(function* ({ input, context }) {
                assertOperator(context)
                const registry = yield* TemplateRegistryService
                return yield* registry.importManifest(input)
            })
    }

    // ── G07-F5: registry trust/sync/publish + project-scoped rollouts ──────

    @Implement(templateContract.listRegistrySources)
    listRegistrySources() {
        return procedure(templateContract.listRegistrySources)
            .use(requireAuth())
            .use(inputless(accessRequired(Settings.can('manage'))))
            .effect(function* ({ context }) {
                assertOperator(context)
                const registry = yield* TemplateRegistryService
                return yield* registry.listSources()
            })
    }

    @Implement(templateContract.createRegistrySource)
    createRegistrySource() {
        return procedure(templateContract.createRegistrySource)
            .use(requireAuth())
            .use(accessRequired(Settings.can('manage')))
            .effect(function* ({ input, context }) {
                const actor = assertOperator(context)
                const registry = yield* TemplateRegistryService
                return yield* registry.createSource(input, actor.userId)
            })
    }

    @Implement(templateContract.updateRegistrySource)
    updateRegistrySource() {
        return procedure(templateContract.updateRegistrySource)
            .use(requireAuth())
            .use(accessRequired(Settings.can('manage')))
            .effect(function* ({ input, context }) {
                assertOperator(context)
                const registry = yield* TemplateRegistryService
                return yield* registry.updateSource(input.body)
            })
    }

    @Implement(templateContract.deleteRegistrySource)
    deleteRegistrySource() {
        return procedure(templateContract.deleteRegistrySource)
            .use(requireAuth())
            .use(accessRequired(Settings.can('manage')))
            .effect(function* ({ input, context }) {
                assertOperator(context)
                const registry = yield* TemplateRegistryService
                return yield* registry.deleteSource(input.body.sourceId)
            })
    }

    @Implement(templateContract.listRegistryEvents)
    listRegistryEvents() {
        return procedure(templateContract.listRegistryEvents)
            .use(requireAuth())
            .use(accessRequired(Settings.can('manage')))
            .effect(function* ({ input, context }) {
                assertOperator(context)
                const registry = yield* TemplateRegistryService
                return yield* registry.listEvents(input.query ?? {})
            })
    }

    @Implement(templateContract.syncRegistrySource)
    syncRegistrySource() {
        return procedure(templateContract.syncRegistrySource)
            .use(requireAuth())
            .use(accessRequired(Settings.can('manage')))
            .effect(function* ({ input, context }) {
                const actor = assertOperator(context)
                const registry = yield* TemplateRegistryService
                return yield* registry.syncSource(input, actor.userId)
            })
    }

    @Implement(templateContract.publishRegistryManifest)
    publishRegistryManifest() {
        return procedure(templateContract.publishRegistryManifest)
            .use(requireAuth())
            .use(accessRequired(Settings.can('manage')))
            .effect(function* ({ input, context }) {
                const actor = assertOperator(context)
                const registry = yield* TemplateRegistryService
                return yield* registry.publishManifest(input, actor.userId)
            })
    }

    @Implement(templateContract.verifyRegistrySignature)
    verifyRegistrySignature() {
        return procedure(templateContract.verifyRegistrySignature)
            .use(requireAuth())
            .use(accessRequired(Settings.can('manage')))
            .effect(function* ({ input, context }) {
                const actor = assertOperator(context)
                const registry = yield* TemplateRegistryService
                return yield* registry.verifySignature(input, actor.userId)
            })
    }

    @Implement(templateContract.rolloutVersion)
    rolloutVersion() {
        return procedure(templateContract.rolloutVersion)
            .use(requireAuth())
            .use(
                accessSelf(
                    'the service proves owner/maintainer access on the installation project before any rollout',
                    ({ context }) => context.auth.user.id
                )
            )
            .effect(function* ({ input, context }) {
                const actor = actorFromContext(context)
                const templates = yield* TemplateService
                return yield* templates.rolloutVersion(input, actor.userId)
            })
    }

    @Implement(templateContract.listRollouts)
    listRollouts() {
        return procedure(templateContract.listRollouts)
            .use(requireAuth())
            .use(
                accessSelf(
                    'the service proves project read access through the installation or project before listing rollouts',
                    ({ context }) => context.auth.user.id
                )
            )
            .effect(function* ({ input, context }) {
                const actor = actorFromContext(context)
                const templates = yield* TemplateService
                return {
                    rollouts: yield* templates.listRollouts(
                        input.query ?? {},
                        actor.userId
                    ),
                }
            })
    }
}
