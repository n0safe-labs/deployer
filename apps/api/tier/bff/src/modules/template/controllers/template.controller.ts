import { Controller } from '@nestjs/common'
import { Implement } from '@orpc/nest'

import { bffContract } from '@deployer/bff-contracts'
import { accessDelegated, procedure } from '@deployer/nest-effect'

import { requireAuth } from '@/core/modules/auth/orpc/middlewares/middlewares'

import { TemplateService } from '../services/template.service'

const DELEGATED =
    'the project service owns the template catalogue checks: reads use the caller session, catalogue writes assert a platform operator, the registry import follows the owner trust policy, and install checks membership on the target project'

/**
 * Templates, mounted for the catalogue and detail screens.
 *
 * Access is delegated exactly as before. Reads are composed by the BFF
 * (`catalogue`, `detail`); the writes, the migration preview/apply pair and the
 * registry manifest import are the project contract's own procedures, edge-gated
 * here. The project service's answer is final, so a refusal reaches the person
 * unchanged.
 */
@Controller()
export class TemplateController {
    @Implement(bffContract.template.catalogue)
    catalogue() {
        return procedure(bffContract.template.catalogue)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const templates = yield* TemplateService
                return yield* templates.catalogue(input)
            })
    }

    @Implement(bffContract.template.detail)
    detail() {
        return procedure(bffContract.template.detail)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const templates = yield* TemplateService
                return yield* templates.detail(input)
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

    /** The project service owns the trust policy; the edge only authenticates. */
    @Implement(bffContract.template.importRegistryManifest)
    importRegistryManifest() {
        return procedure(bffContract.template.importRegistryManifest)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const templates = yield* TemplateService
                return yield* templates.importRegistryManifest(input)
            })
    }
}
