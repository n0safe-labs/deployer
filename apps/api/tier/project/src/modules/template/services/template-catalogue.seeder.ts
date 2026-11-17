import { Context, Effect } from 'effect'

import { TemplateService } from './template.service'

/**
 * Seeds the built-in catalogue once, at boot (FEAT-002).
 *
 * A failed seed is logged and ignored: a database that is not migrated yet must
 * not take the whole service down, and the next boot retries. The catalogue is
 * also readable from the static module, so a missing seed degrades to fewer
 * rows, never to a broken read.
 */
export class TemplateCatalogueSeeder extends Context.Service<
    TemplateCatalogueSeeder,
    { readonly onModuleInit: () => Effect.Effect<void> }
>()('project/TemplateCatalogueSeeder') {
    static readonly live = {
        onModuleInit: () =>
            Effect.gen(function* () {
                const templates = yield* TemplateService
                const result = yield* templates.seedCatalogue()
                if (result.inserted > 0) {
                    yield* Effect.logInfo(
                        `template catalogue seeded: ${String(result.inserted)} entries`
                    )
                }
            }).pipe(
                Effect.catchCause((cause) =>
                    Effect.logWarning(
                        `template catalogue seed skipped: ${String(cause)}`
                    )
                )
            ),
    }
}
