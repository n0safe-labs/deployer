import { oc } from '@orpc/contract'
import { openapi } from '@orpc/openapi'
import z from 'zod/v4'

import { standard, standardDomainErrorContracts } from '@deployer/orpc-utils'
import {
    secretsProviderDeletedSchema,
    secretsProviderHealthSchema,
    secretsProviderKeyPreviewBodySchema,
    secretsProviderKeyPreviewSchema,
    secretsProviderKindSchema,
    secretsProviderListSchema,
    secretsProviderRotateSchema,
    secretsProviderUpdateSchema,
    secretsProviderViewSchema,
} from '@deployer/runtime-contracts/modules/secrets-providers'

export * from '@deployer/runtime-contracts/modules/secrets-providers'

/**
 * External secrets providers — Settings → Secrets → Providers.
 *
 * The runtime owns the sealed provider documents, the HTTP clients, the
 * reference resolution, the delete guard and the live probe. This is the
 * console's public surface under `/secrets-providers/*`; it preserves the
 * runtime shapes and only forwards.
 *
 * Reads are authenticated. Every write, the live test and credential rotation
 * require a platform operator role on both sides of the boundary.
 */

const viewOps = standard.zod(
    z.object({ type: secretsProviderKindSchema }),
    'secretsProvider'
)
const listOps = standard.zod(secretsProviderListSchema, 'secretsProviderList')
const healthOps = standard.zod(
    secretsProviderHealthSchema,
    'secretsProviderHealth'
)
const previewOps = standard.zod(
    secretsProviderKeyPreviewSchema,
    'secretsProviderKeyPreview'
)
const deletedOps = standard.zod(
    secretsProviderDeletedSchema,
    'secretsProviderDeleted'
)

const providerPath = z.object({ provider: secretsProviderKindSchema })

export const bffSecretsProviderListContract = listOps
    .list()
    .path('/')
    .input(z.object({}))
    .output(secretsProviderListSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const bffSecretsProviderGetContract = viewOps
    .read()
    .path('/{provider}')
    .input((b) => b.params(providerPath))
    .output(secretsProviderViewSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const bffSecretsProviderUpsertContract = viewOps
    .create()
    .method('PUT')
    .path('/{provider}')
    .input((b) => b.params(providerPath).body(secretsProviderUpdateSchema))
    .output(secretsProviderViewSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const bffSecretsProviderDeleteContract = deletedOps
    .delete()
    .path('/{provider}')
    .input((b) => b.params(providerPath))
    .output(secretsProviderDeletedSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/** Test the SAVED configuration; no body can redirect the probe. */
export const bffSecretsProviderTestContract = healthOps
    .create()
    .path('/{provider}/test')
    .input((b) => b.params(providerPath).body(z.object({}).optional()))
    .output(secretsProviderHealthSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/** A live status probe, called when the screen opens or the operator asks. Never polled. */
export const bffSecretsProviderStatusContract = healthOps
    .read()
    .path('/{provider}/status')
    .input((b) => b.params(providerPath).body(z.object({}).optional()))
    .output(secretsProviderHealthSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const bffSecretsProviderKeysContract = previewOps
    .create()
    .path('/{provider}/keys')
    .input((b) =>
        b.params(providerPath).body(secretsProviderKeyPreviewBodySchema)
    )
    .output(secretsProviderKeyPreviewSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const bffSecretsProviderRotateContract = viewOps
    .create()
    .path('/{provider}/rotate')
    .input((b) => b.params(providerPath).body(secretsProviderRotateSchema))
    .output(secretsProviderViewSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const secretsProvidersContract = oc
    .meta(
        openapi({ tags: ['Secrets Providers'], prefix: '/secrets-providers' })
    )
    .router({
        list: bffSecretsProviderListContract,
        get: bffSecretsProviderGetContract,
        upsert: bffSecretsProviderUpsertContract,
        delete: bffSecretsProviderDeleteContract,
        test: bffSecretsProviderTestContract,
        status: bffSecretsProviderStatusContract,
        keys: bffSecretsProviderKeysContract,
        rotate: bffSecretsProviderRotateContract,
    })

export type SecretsProvidersContract = typeof secretsProvidersContract
