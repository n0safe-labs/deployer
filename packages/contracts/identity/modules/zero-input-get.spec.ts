import { describe, expect, it } from 'vitest'

import { organizationListContract } from './organization/crud'
import {
    scimTokenListContract,
    ssoProviderListContract,
    ssoPublicProvidersContract,
} from './sso/crud'

/**
 * A GET with no inputs must accept the empty query the OpenAPI codec sends.
 *
 * `RouteBuilder` defaults a missing input to `voidSchema()`, so a zero-input GET
 * built without `.input(...)` rejects the codec's `{}` with "Invalid input:
 * expected undefined, received object". The direct form `z.object({}).optional()`
 * is what reaches the built contract, so every zero-input GET declares it.
 */

interface StandardSchemaLike {
    '~standard': {
        validate: (
            input: unknown
        ) => Promise<{ issues?: unknown }> | { issues?: unknown }
    }
}

interface BuiltContract {
    '~orpc': { inputSchemas?: readonly unknown[] }
}

/** The schema the running handler validates with — not a local copy. */
function contractInputSchema(contract: BuiltContract): StandardSchemaLike {
    const schema = contract['~orpc'].inputSchemas?.[0] as
        | StandardSchemaLike
        | undefined
    if (schema === undefined) {
        throw new Error('the contract declares no input schema')
    }
    return schema
}

const zeroInputGets: { name: string; contract: BuiltContract }[] = [
    {
        name: 'organizationListContract GET /organizations',
        contract: organizationListContract,
    },
    {
        name: 'ssoProviderListContract GET /sso/providers',
        contract: ssoProviderListContract,
    },
    {
        name: 'ssoPublicProvidersContract GET /sso/public/providers',
        contract: ssoPublicProvidersContract,
    },
    {
        name: 'scimTokenListContract GET /sso/scim-tokens',
        contract: scimTokenListContract,
    },
]

describe('identity zero-input GET contracts', () => {
    for (const { name, contract } of zeroInputGets) {
        it(`${name} accepts the empty query the OpenAPI codec sends`, async () => {
            const schema = contractInputSchema(contract)
            const result = await schema['~standard'].validate({})
            expect(result).not.toHaveProperty('issues')
        })
    }
})
