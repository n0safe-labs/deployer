import { Context, Effect } from 'effect'

import { templateContract } from '@deployer/bff-contracts'
import type { TemplateListInput } from '@deployer/bff-contracts'
import type {
    TemplateCompatibilityValidationInput,
    TemplateCreateInput,
    TemplateInstallInput,
    TemplateResolveInput,
    TemplateSetResolveInput,
    TemplateSetValidationInput,
    TemplateUpdateInput,
    TemplateValidationInput,
    TemplateVersionMigrationApplyInput,
    TemplateVersionMigrationListInput,
    TemplateVersionMigrationPreviewInput,
} from '@deployer/contracts-entities'

import { TemplateClientsPort } from '../template.ports'

/**
 * The template catalogue, delegated to the project service.
 *
 * ── WHY THIS CLASS HOLDS NO RULE ────────────────────────────────────────────
 * The project service owns every template rule: the catalogue rows, structural and semantic
 * validation, compatibility, resolution, version migrations, and install (which creates the
 * real project/environment/service rows). This service only binds the same contract to the
 * project client and forwards each answer, so a refusal reaches the person unchanged.
 *
 * ── WHY THE ANSWERS ARE FORWARDED AS-IS ─────────────────────────────────────
 * `templateContract` is the wizard's screen contract already: its list is the catalogue the
 * create-service flow renders and its install result names the rows it created. Re-shaping
 * here would invent a second copy of the same catalogue; the edge adds auth and the delegated
 * declaration, nothing else.
 */
class TemplateServiceImpl {
    list(input: { query: TemplateListInput }) {
        return Effect.gen(function* () {
            const clients = yield* TemplateClientsPort
            return yield* clients
                .effectFor('project', templateContract)
                .list(input)
        })
    }

    findById(input: { params: { id: string } }) {
        return Effect.gen(function* () {
            const clients = yield* TemplateClientsPort
            return yield* clients
                .effectFor('project', templateContract)
                .findById(input)
        })
    }

    create(input: TemplateCreateInput) {
        return Effect.gen(function* () {
            const clients = yield* TemplateClientsPort
            return yield* clients
                .effectFor('project', templateContract)
                .create(input)
        })
    }

    update(input: TemplateUpdateInput) {
        return Effect.gen(function* () {
            const clients = yield* TemplateClientsPort
            return yield* clients
                .effectFor('project', templateContract)
                .update(input)
        })
    }

    delete(input: { params: { id: string } }) {
        return Effect.gen(function* () {
            const clients = yield* TemplateClientsPort
            return yield* clients
                .effectFor('project', templateContract)
                .delete(input)
        })
    }

    getCompatibilityMatrix() {
        return Effect.gen(function* () {
            const clients = yield* TemplateClientsPort
            return yield* clients
                .effectFor('project', templateContract)
                .getCompatibilityMatrix({})
        })
    }

    validateCompatibility(input: TemplateCompatibilityValidationInput) {
        return Effect.gen(function* () {
            const clients = yield* TemplateClientsPort
            return yield* clients
                .effectFor('project', templateContract)
                .validateCompatibility(input)
        })
    }

    validate(input: TemplateValidationInput) {
        return Effect.gen(function* () {
            const clients = yield* TemplateClientsPort
            return yield* clients
                .effectFor('project', templateContract)
                .validate(input)
        })
    }

    validateStructural(
        input: TemplateValidationInput & { mode: 'structural' }
    ) {
        return Effect.gen(function* () {
            const clients = yield* TemplateClientsPort
            return yield* clients
                .effectFor('project', templateContract)
                .validateStructural(input)
        })
    }

    validateSemantic(input: TemplateValidationInput & { mode: 'semantic' }) {
        return Effect.gen(function* () {
            const clients = yield* TemplateClientsPort
            return yield* clients
                .effectFor('project', templateContract)
                .validateSemantic(input)
        })
    }

    validateSet(input: TemplateSetValidationInput) {
        return Effect.gen(function* () {
            const clients = yield* TemplateClientsPort
            return yield* clients
                .effectFor('project', templateContract)
                .validateSet(input)
        })
    }

    resolve(input: TemplateResolveInput) {
        return Effect.gen(function* () {
            const clients = yield* TemplateClientsPort
            return yield* clients
                .effectFor('project', templateContract)
                .resolve(input)
        })
    }

    resolveSet(input: TemplateSetResolveInput) {
        return Effect.gen(function* () {
            const clients = yield* TemplateClientsPort
            return yield* clients
                .effectFor('project', templateContract)
                .resolveSet(input)
        })
    }

    listVersionMigrations(input: {
        query?: TemplateVersionMigrationListInput
    }) {
        return Effect.gen(function* () {
            const clients = yield* TemplateClientsPort
            return yield* clients
                .effectFor('project', templateContract)
                .listVersionMigrations({ query: input.query ?? {} })
        })
    }

    previewVersionMigration(input: TemplateVersionMigrationPreviewInput) {
        return Effect.gen(function* () {
            const clients = yield* TemplateClientsPort
            return yield* clients
                .effectFor('project', templateContract)
                .previewVersionMigration(input)
        })
    }

    applyVersionMigration(input: TemplateVersionMigrationApplyInput) {
        return Effect.gen(function* () {
            const clients = yield* TemplateClientsPort
            return yield* clients
                .effectFor('project', templateContract)
                .applyVersionMigration(input)
        })
    }

    install(input: TemplateInstallInput) {
        return Effect.gen(function* () {
            const clients = yield* TemplateClientsPort
            return yield* clients
                .effectFor('project', templateContract)
                .install(input)
        })
    }

    listInstallations(input: {
        query?: { projectId?: string; templateId?: string }
    }) {
        return Effect.gen(function* () {
            const clients = yield* TemplateClientsPort
            return yield* clients
                .effectFor('project', templateContract)
                .listInstallations({ query: input.query ?? {} })
        })
    }
}

export type TemplateServiceShape = TemplateServiceImpl

export class TemplateService extends Context.Service<
    TemplateService,
    TemplateServiceShape
>()('bff/TemplateService') {
    static readonly live = TemplateServiceImpl
}
