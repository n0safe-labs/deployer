import { Effect } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import { DatabasePort } from '@deployer/shared/core/modules/database/storage'

import { TemplateStore } from '../repositories/template.repository'

import { TemplateServiceImpl } from './template/template.service'
import {
    TEMPLATE_CATALOGUE_REVISION,
    TEMPLATE_CATALOGUE_VERSIONS,
} from './template-catalogue/template-catalogue'

import type { TemplateStoreShape } from '../repositories/template.repository'

/**
 * The seeder's gate: the stored revision decides whether the catalogue is
 * reconciled at all. A lower revision passes every published row + the new
 * revision to the store; the store owns insert/update/skip.
 */

type PublishedRow = {
    template: { key: string; version: string }
    metadata: Record<string, unknown>
}

function harness(revision: number, written = { inserted: 3, updated: 1 }) {
    const store = {
        getCatalogueRevision: vi.fn(() => Effect.succeed(revision)),
        reconcileCatalogue: vi.fn((_rows: readonly PublishedRow[]) =>
            Effect.succeed({ ...written, skipped: 0 })
        ),
    }
    const run = <A, E>(
        effect: Effect.Effect<A, E, TemplateStore | DatabasePort>
    ) =>
        Effect.runPromise(
            effect.pipe(
                Effect.provideService(
                    TemplateStore,
                    store as unknown as TemplateStoreShape
                ),
                Effect.provideService(DatabasePort, { db: {} } as never)
            )
        )
    return { store, run }
}

describe('TemplateService.seedCatalogue', () => {
    it('does nothing when the stored revision is current', async () => {
        const h = harness(TEMPLATE_CATALOGUE_REVISION)

        const result = await h.run(new TemplateServiceImpl().seedCatalogue())

        expect(result).toEqual({ inserted: 0, updated: 0 })
        expect(h.store.reconcileCatalogue).not.toHaveBeenCalled()
    })

    it('reconciles every published row when the revision is behind', async () => {
        const h = harness(TEMPLATE_CATALOGUE_REVISION - 1)

        const result = await h.run(new TemplateServiceImpl().seedCatalogue())

        expect(result).toEqual({ inserted: 3, updated: 1 })
        const rows = h.store.reconcileCatalogue.mock.calls[0]?.[0] ?? []
        expect(rows).toHaveLength(TEMPLATE_CATALOGUE_VERSIONS.length)
        expect(rows[0]?.metadata).toHaveProperty('versionInfo')
        expect(h.store.reconcileCatalogue).toHaveBeenCalledWith(
            expect.any(Array),
            TEMPLATE_CATALOGUE_REVISION
        )
    })
})
