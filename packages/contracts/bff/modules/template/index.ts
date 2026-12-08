import { oc } from '@orpc/contract'
import { openapi } from '@orpc/openapi'

import {
    templateApplyVersionMigrationContract,
    templateCreateContract,
    templateDeleteContract,
    templateInstallContract,
    templatePreviewVersionMigrationContract,
    templateUpdateContract,
} from '@deployer/project-contracts/modules/template/index'

import { templateCatalogueContract } from './catalogue'
import { templateDetailContract } from './detail'

/**
 * Templates — the dashboard's screen contract.
 *
 * ── WHAT THE EDGE OWNS ──────────────────────────────────────────────────────
 * Two composed reads (`catalogue`, `detail`) answer what the list and detail
 * pages render, including validation and compatibility. They are not the
 * project service's procedures: the owner keeps `list`/`findById`/`validate`/
 * `validateCompatibility`/`listInstallations`/`listVersionMigrations` for its own
 * surface, and the edge calls them concurrently.
 *
 * ── WHAT THE EDGE FORWARDS ──────────────────────────────────────────────────
 * The catalogue writes (`create`/`update`/`delete`), the migration preview/apply
 * pair, and `install`. Those are ACTIONS with rules the owner must enforce and
 * an edge gate the BFF must apply; re-declaring their shape here would drift.
 * The input/output schemas are the project contract's own.
 */
export const bffTemplateContract = oc
    .meta(openapi({ tags: ['Template'], prefix: '/templates' }))
    .router({
        catalogue: templateCatalogueContract,
        detail: templateDetailContract,
        create: templateCreateContract,
        update: templateUpdateContract,
        delete: templateDeleteContract,
        previewVersionMigration: templatePreviewVersionMigrationContract,
        applyVersionMigration: templateApplyVersionMigrationContract,
        install: templateInstallContract,
    })

export type BffTemplateContract = typeof bffTemplateContract

export * from './catalogue'
export * from './detail'

export type {
    TemplateInstallInput,
    TemplateListInput,
} from '@deployer/project-contracts/modules/template/index'
