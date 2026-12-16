import { Controller } from '@nestjs/common'
import { Implement } from '@orpc/nest'

import { bffContract } from '@deployer/bff-contracts'
import { accessDelegated, procedure } from '@deployer/nest-effect'
import { requireAuth } from '@deployer/shared/core/modules/auth/orpc/middlewares/middlewares'

import { TemplateService } from '../services/template.service'

const DELEGATED =
    'the project service owns the template catalogue checks: reads use the caller session, catalogue writes assert a platform operator, the registry import follows the owner trust policy, install checks membership on the target project, marketplace browse and parameter validation follow the owner rules, and verification runs assert a platform operator'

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

    @Implement(bffContract.template.browseCatalogue)
    browseCatalogue() {
        return procedure(bffContract.template.browseCatalogue)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const templates = yield* TemplateService
                return yield* templates.browseCatalogue(input)
            })
    }

    @Implement(bffContract.template.validateParameters)
    validateParameters() {
        return procedure(bffContract.template.validateParameters)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const templates = yield* TemplateService
                return yield* templates.validateParameters(input)
            })
    }

    @Implement(bffContract.template.runVerification)
    runVerification() {
        return procedure(bffContract.template.runVerification)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const templates = yield* TemplateService
                return yield* templates.runVerification(input)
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

    // ── G07-F5: registry management + rollout forwarding ───────────────────

    @Implement(bffContract.template.listRegistryManifests)
    listRegistryManifests() {
        return procedure(bffContract.template.listRegistryManifests)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* () {
                const templates = yield* TemplateService
                return yield* templates.listRegistryManifests()
            })
    }

    @Implement(bffContract.template.listRegistrySources)
    listRegistrySources() {
        return procedure(bffContract.template.listRegistrySources)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* () {
                const templates = yield* TemplateService
                return yield* templates.listRegistrySources()
            })
    }

    @Implement(bffContract.template.createRegistrySource)
    createRegistrySource() {
        return procedure(bffContract.template.createRegistrySource)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const templates = yield* TemplateService
                return yield* templates.createRegistrySource(input)
            })
    }

    @Implement(bffContract.template.updateRegistrySource)
    updateRegistrySource() {
        return procedure(bffContract.template.updateRegistrySource)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const templates = yield* TemplateService
                return yield* templates.updateRegistrySource(input)
            })
    }

    @Implement(bffContract.template.deleteRegistrySource)
    deleteRegistrySource() {
        return procedure(bffContract.template.deleteRegistrySource)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const templates = yield* TemplateService
                return yield* templates.deleteRegistrySource(input)
            })
    }

    @Implement(bffContract.template.listRegistryEvents)
    listRegistryEvents() {
        return procedure(bffContract.template.listRegistryEvents)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const templates = yield* TemplateService
                return yield* templates.listRegistryEvents(input)
            })
    }

    @Implement(bffContract.template.syncRegistrySource)
    syncRegistrySource() {
        return procedure(bffContract.template.syncRegistrySource)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const templates = yield* TemplateService
                return yield* templates.syncRegistrySource(input)
            })
    }

    @Implement(bffContract.template.publishRegistryManifest)
    publishRegistryManifest() {
        return procedure(bffContract.template.publishRegistryManifest)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const templates = yield* TemplateService
                return yield* templates.publishRegistryManifest(input)
            })
    }

    @Implement(bffContract.template.verifyRegistrySignature)
    verifyRegistrySignature() {
        return procedure(bffContract.template.verifyRegistrySignature)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const templates = yield* TemplateService
                return yield* templates.verifyRegistrySignature(input)
            })
    }

    @Implement(bffContract.template.rolloutVersion)
    rolloutVersion() {
        return procedure(bffContract.template.rolloutVersion)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const templates = yield* TemplateService
                return yield* templates.rolloutVersion(input)
            })
    }

    @Implement(bffContract.template.listRollouts)
    listRollouts() {
        return procedure(bffContract.template.listRollouts)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const templates = yield* TemplateService
                return yield* templates.listRollouts(input)
            })
    }
}
