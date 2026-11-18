import { describe, expect, it } from 'vitest'

import {
    builderConfigValidators,
    builderSchemasCatalog,
    buildersCatalog,
    providerConfigValidators,
    providerSchemasCatalog,
    providersCatalog,
} from '@deployer/provider-schema'
import {
    deploymentBuilderKindSchema,
    deploymentProviderKindSchema,
} from '@deployer/shared/core/modules/deployment/services/deployment-provider-builder-runner-state-machine.service'

/**
 * DEPLOY-123 — the catalogs must describe what the deployment pipeline can run.
 *
 * The existing integrity spec (`@deployer/provider-schema`) checks the catalogs against
 * EACH OTHER; a catalog can be perfectly self-consistent and still advertise a provider or
 * builder no code path dispatches. These assertions compare the catalogs to the enums the
 * runtime and the state machine actually parse, so adding an enum value without a catalog
 * entry (or leaving a catalog entry whose kind no longer exists) fails CI.
 *
 * The enums are read from the domain module rather than re-listed here on purpose: a second
 * hand-written list is how `static` stayed in this catalog long after the provider kind was
 * gone.
 */
const providerIds = providersCatalog.map((provider) => provider.id).sort()
const builderIds = buildersCatalog.map((builder) => builder.id).sort()

describe('provider catalog parity (DEPLOY-123)', () => {
    it('lists exactly the provider kinds the deployment pipeline dispatches', () => {
        expect(providerIds).toEqual(
            [...deploymentProviderKindSchema.options].sort()
        )
    })

    it('lists exactly the builder kinds the deployment pipeline accepts', () => {
        expect(builderIds).toEqual(
            [...deploymentBuilderKindSchema.options].sort()
        )
    })

    it('gives every catalogued provider a config schema and a validator', () => {
        for (const id of providerIds) {
            expect(providerSchemasCatalog[id], `schema for ${id}`).toBeDefined()
            expect(
                providerConfigValidators[id],
                `validator for ${id}`
            ).toBeDefined()
        }
    })

    it('has no provider schema or validator for a provider it does not offer', () => {
        const catalogued = new Set(providerIds)

        expect(
            Object.keys(providerSchemasCatalog).filter(
                (id) => !catalogued.has(id)
            )
        ).toEqual([])
        expect(
            Object.keys(providerConfigValidators).filter(
                (id) => !catalogued.has(id)
            )
        ).toEqual([])
    })

    it('gives every catalogued builder a config schema and a validator', () => {
        for (const id of builderIds) {
            expect(builderSchemasCatalog[id], `schema for ${id}`).toBeDefined()
            expect(
                builderConfigValidators[id],
                `validator for ${id}`
            ).toBeDefined()
        }
    })

    it('only claims builders a provider can actually run', () => {
        const known = new Set(builderIds)
        const bogus = providersCatalog.flatMap((provider) =>
            provider.supportedBuilders
                .filter((builder) => !known.has(builder))
                .map((builder) => `${provider.id} -> ${builder}`)
        )

        expect(bogus).toEqual([])
    })
})
