import { Cause, Context, Effect } from 'effect'

import { TemplateService } from '../template/template.service'

/**
 * Reconciles the built-in catalogue at boot (FEAT-002).
 *
 * The service reads the stored catalogue revision and only works when it is
 * behind the published one; the store then inserts missing rows and updates
 * existing system rows in place. A failed reconcile is REPORTED and fails boot:
 * the catalogue is the feature's whole data set, and an empty list reads as "no
 * templates" rather than "the schema is not migrated". The common cause is a
 * missing table (`relation "deployment_templates" does not exist`), i.e. the
 * global migrations have not been applied to this database.
 */
export class TemplateCatalogueSeeder extends Context.Service<
    TemplateCatalogueSeeder,
    { readonly onModuleInit: () => Effect.Effect<void, unknown> }
>()('project/TemplateCatalogueSeeder') {
    static readonly live = {
        onModuleInit: () =>
            Effect.gen(function* () {
                const templates = yield* TemplateService
                const result = yield* templates.seedCatalogue()
                if (result.inserted > 0 || result.updated > 0) {
                    yield* Effect.logInfo(
                        `template catalogue reconciled: ${String(result.inserted)} inserted, ${String(result.updated)} updated`
                    )
                }
            }).pipe(
                Effect.tapCause((cause) =>
                    Effect.logError(
                        `template catalogue seed failed — apply the global migrations (packages/nest/schema/migrations/global) and restart: ${Cause.pretty(cause)}`
                    )
                )
            ),
    }
}
