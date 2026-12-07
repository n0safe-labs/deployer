import { Controller } from '@nestjs/common'
import { Implement } from '@orpc/nest'

import { bffContract } from '@deployer/bff-contracts'
import { accessDelegated, procedure } from '@deployer/nest-effect'

import { requireAuth } from '@/core/modules/auth/orpc/middlewares'

import { TemplateService } from '../services/template.service'

const DELEGATED =
    'the project service owns the template catalogue checks: reads use the caller session, catalogue writes assert a platform operator, and install checks membership on the target project'

/**
 * The template catalogue, mounted for the create-service wizard.
 *
 * Access is delegated. The project service requires a session on every read and install, an
 * operator platform role on catalogue writes, and project membership on the install target; its
 * answer is final. The BFF restates none of that, so a refusal reaches the person unchanged.
 */
@Controller()
export class TemplateController {
    @Implement(bffContract.template.list)
    list() {
        return procedure(bffContract.template.list)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const templates = yield* TemplateService
                return yield* templates.list(input)
            })
    }

    @Implement(bffContract.template.findById)
    findById() {
        return procedure(bffContract.template.findById)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const templates = yield* TemplateService
                return yield* templates.findById(input)
            })
    }

    @Implement(bffContract.template.create)
    create() {
        return procedure(bffContract.template.create)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const templates = yield* TemplateService
                return yield* templates.create(input)
            })
    }

    @Implement(bffContract.template.update)
    update() {
        return procedure(bffContract.template.update)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const templates = yield* TemplateService
                return yield* templates.update(input)
            })
    }

    @Implement(bffContract.template.delete)
    delete() {
        return procedure(bffContract.template.delete)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const templates = yield* TemplateService
                return yield* templates.delete(input)
            })
    }

    @Implement(bffContract.template.getCompatibilityMatrix)
    getCompatibilityMatrix() {
        return procedure(bffContract.template.getCompatibilityMatrix)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* () {
                const templates = yield* TemplateService
                return yield* templates.getCompatibilityMatrix()
            })
    }

    @Implement(bffContract.template.validateCompatibility)
    validateCompatibility() {
        return procedure(bffContract.template.validateCompatibility)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const templates = yield* TemplateService
                return yield* templates.validateCompatibility(input)
            })
    }

    @Implement(bffContract.template.validate)
    validate() {
        return procedure(bffContract.template.validate)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const templates = yield* TemplateService
                return yield* templates.validate(input)
            })
    }

    @Implement(bffContract.template.validateStructural)
    validateStructural() {
        return procedure(bffContract.template.validateStructural)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const templates = yield* TemplateService
                return yield* templates.validateStructural(input)
            })
    }

    @Implement(bffContract.template.validateSemantic)
    validateSemantic() {
        return procedure(bffContract.template.validateSemantic)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const templates = yield* TemplateService
                return yield* templates.validateSemantic(input)
            })
    }

    @Implement(bffContract.template.validateSet)
    validateSet() {
        return procedure(bffContract.template.validateSet)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const templates = yield* TemplateService
                return yield* templates.validateSet(input)
            })
    }

    @Implement(bffContract.template.resolve)
    resolve() {
        return procedure(bffContract.template.resolve)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const templates = yield* TemplateService
                return yield* templates.resolve(input)
            })
    }

    @Implement(bffContract.template.resolveSet)
    resolveSet() {
        return procedure(bffContract.template.resolveSet)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const templates = yield* TemplateService
                return yield* templates.resolveSet(input)
            })
    }

    @Implement(bffContract.template.listVersionMigrations)
    listVersionMigrations() {
        return procedure(bffContract.template.listVersionMigrations)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const templates = yield* TemplateService
                return yield* templates.listVersionMigrations(input)
            })
    }

    @Implement(bffContract.template.previewVersionMigration)
    previewVersionMigration() {
        return procedure(bffContract.template.previewVersionMigration)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const templates = yield* TemplateService
                return yield* templates.previewVersionMigration(input)
            })
    }

    @Implement(bffContract.template.applyVersionMigration)
    applyVersionMigration() {
        return procedure(bffContract.template.applyVersionMigration)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const templates = yield* TemplateService
                return yield* templates.applyVersionMigration(input)
            })
    }

    @Implement(bffContract.template.install)
    install() {
        return procedure(bffContract.template.install)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const templates = yield* TemplateService
                return yield* templates.install(input)
            })
    }

    @Implement(bffContract.template.listInstallations)
    listInstallations() {
        return procedure(bffContract.template.listInstallations)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const templates = yield* TemplateService
                return yield* templates.listInstallations(input)
            })
    }
}
