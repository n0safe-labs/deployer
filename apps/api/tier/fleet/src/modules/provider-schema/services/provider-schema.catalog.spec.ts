import { Effect } from 'effect'
import { describe, expect, it } from 'vitest'

import { providersCatalog } from '@deployer/provider-schema'

import { CodeProviderRegistryService } from '../../providers/code/shared/code-provider-registry.service'

/**
 * DEPLOY-038 — the SERVED provider catalog against the providers fleet dispatches.
 *
 * `provider-catalog.parity.spec.ts` pins the catalog to the provider KIND enum; this pins it to the
 * registry that actually resolves a checkout. They are different failure modes: an enum member with no
 * registered provider is offered and then cannot resolve, which is exactly how `static` survived.
 */
describe('provider catalog ↔ registered providers (DEPLOY-038)', () => {
    it('serves exactly the registered source providers', async () => {
        const registered = await Effect.runPromise(
            new CodeProviderRegistryService.live().listProviderTypes()
        )

        expect(providersCatalog.map((provider) => provider.id).sort()).toEqual(
            [...registered].sort()
        )
    })
})
