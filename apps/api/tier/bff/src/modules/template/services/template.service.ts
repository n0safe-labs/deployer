import { Context, Effect } from 'effect'

import type {
    DeploymentTemplate,
    TemplateCompatibilityValidationInput,
    TemplateCreateInput,
    TemplateNodeFacts,
    TemplateUpdateInput,
    TemplateVersionMigrationApplyInput,
    TemplateVersionMigrationPreviewInput,
} from '@deployer/contracts-entities'
import type {
    TemplateDetailSection,
    TemplateListInput,
} from '@deployer/bff-contracts'
import { templateContract } from '@deployer/project-contracts/modules/template/index'
import type { TemplateInstallInput } from '@deployer/project-contracts/modules/template/index'

import {
    optional,
    type Section,
} from '../../shared/services/screen-read.service'
import { TemplateClientsPort } from '../template.ports'

/**
 * Templates — the screen reads and the writes that need the edge gate.
 *
 * ── WHAT THIS SERVICE OWNS ──────────────────────────────────────────────────
 * Two composed reads: `catalogue` (rows + the version registry in one answer) and
 * `detail` (row + installations + registry + validation + compatibility). The
 * project service owns every rule; this class asks for the sections concurrently
 * and composes the payload the detail page renders. It is not a one-to-one proxy:
 * only the actions whose rules/access must stay at the owner are forwarded.
 *
 * ── WHY FAILURES ARE NAMED, NOT QUOTED ─────────────────────────────────────
 * `notChecked` carries section NAMES. A client error message can contain a URL or
 * a credential fragment; it is logged here and never copied into the payload.
 */
class TemplateServiceImpl {
    /** One read for the catalogue page: the rows plus the newest version per kind. */
    catalogue(input: { query: TemplateListInput }) {
        return Effect.gen(function* () {
            const clients = yield* TemplateClientsPort
            const templates = clients.effectFor('project', templateContract)
            const page = yield* templates.list(input)

            const sections: Section[] = []
            const migrations = yield* optional(
                sections,
                'migrations',
                templates.listVersionMigrations({ query: {} })
            )

            const notChecked: 'migrations'[] =
                migrations === null ? ['migrations'] : []

            return {
                data: page.data,
                latestVersions: migrations?.latestVersions ?? [],
                notChecked,
            }
        })
    }

    /**
     * One read for the detail page. The template row is required (a 404 stays a
     * 404); every other section degrades and is named in `notChecked`.
     */
    detail(input: {
        params: { templateId: string }
        body: { target?: TemplateNodeFacts }
    }) {
        return Effect.gen(function* () {
            const clients = yield* TemplateClientsPort
            const templates = clients.effectFor('project', templateContract)
            const template = yield* templates.findById({
                params: { id: input.params.templateId },
            })

            const sections: Section[] = []
            const notChecked: TemplateDetailSection[] = []
            const track = <A>(name: TemplateDetailSection, value: A | null) => {
                if (value === null) notChecked.push(name)
                return value
            }

            const compatibilityInput: TemplateCompatibilityValidationInput = {
                templateId: template.id,
                ...(input.body.target === undefined
                    ? {}
                    : { target: input.body.target }),
            }

            const [installations, migrations, validation, gateCompatibility] =
                yield* Effect.all(
                    [
                        optional(
                            sections,
                            'installations',
                            templates.listInstallations({
                                query: { templateId: template.id },
                            })
                        ),
                        optional(
                            sections,
                            'migrations',
                            templates.listVersionMigrations({ query: {} })
                        ),
                        optional(
                            sections,
                            'validation',
                            templates.validate({
                                template: validationInputOf(template),
                            })
                        ),
                        // The install gate is server-sourced; the what-if below
                        // never replaces it.
                        optional(
                            sections,
                            'installCompatibility',
                            templates.validateCompatibility({
                                templateId: template.id,
                            })
                        ),
                    ] as const,
                    { concurrency: 'unbounded' }
                )

            const compatibility =
                input.body.target === undefined
                    ? gateCompatibility
                    : yield* optional(
                          sections,
                          'compatibility',
                          templates.validateCompatibility(compatibilityInput)
                      )

            const installCompatibility = track(
                'installCompatibility',
                gateCompatibility
            )

            return {
                template,
                installations:
                    track('installations', installations)?.data ?? [],
                migrations: track('migrations', migrations) ?? {
                    transforms: [],
                    latestVersions: [],
                },
                validation: track('validation', validation),
                installCompatibility,
                compatibility:
                    input.body.target === undefined
                        ? installCompatibility
                        : track('compatibility', compatibility),
                compatibilitySource:
                    input.body.target === undefined
                        ? ('none' as const)
                        : ('operator-what-if' as const),
                notChecked,
            }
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

    /** The one write that must cross the edge gate: it creates real resources. */
    install(input: TemplateInstallInput) {
        return Effect.gen(function* () {
            const clients = yield* TemplateClientsPort
            return yield* clients
                .effectFor('project', templateContract)
                .install(input)
        })
    }
}

/**
 * The stored row as `template.validate` reads it. The validation contract takes
 * the candidate untyped on purpose, so this is the same shape the owner stores.
 */
function validationInputOf(template: DeploymentTemplate) {
    return {
        key: template.key,
        name: template.name,
        ...(template.description === null
            ? {}
            : { description: template.description }),
        kind: template.kind,
        scope: template.scope,
        version: template.version,
        status: template.status,
        isSystem: template.isSystem,
        ...(template.metadata === null ? {} : { metadata: template.metadata }),
        config: template.config,
    }
}

export type TemplateServiceShape = TemplateServiceImpl

export class TemplateService extends Context.Service<
    TemplateService,
    TemplateServiceShape
>()('bff/TemplateService') {
    static readonly live = TemplateServiceImpl
}
