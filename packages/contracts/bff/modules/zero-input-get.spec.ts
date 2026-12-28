import { describe, expect, it } from 'vitest'

import { templateListRegistryManifestsContract } from '@deployer/project-contracts/modules/template/registry'

import { aiControlContract, aiStatusContract } from './ai/ai'
import {
    billingAccountGetContract,
    billingAccountPaymentMethodsContract,
    billingBudgetListContract,
    billingCostCentreListContract,
    billingMetaGetContract,
    billingSubscriptionGetContract,
} from './billing/billing'
import {
    bffScimTokenListContract,
    bffSsoProviderListContract,
    bffSsoPublicProvidersContract,
} from './identity/identity-sso'
import { networkReachabilityContract } from './edge/network'
import { setupContract } from './setup'

/**
 * A GET with no inputs must accept the empty query the OpenAPI codec sends.
 *
 * `RouteBuilder` defaults a missing input to `voidSchema()`, so a zero-input
 * GET built without `.input(...)` rejects the codec's `{}` with
 * "Invalid input: expected undefined, received object". The callback form of
 * `.input((b) => b.query(...))` does not fix it: the input builder is in
 * direct-body mode and returns the raw (empty) body, silently discarding the
 * callback. The direct form `z.object({}).optional()` is what reaches the
 * built contract, so every zero-input GET declares it explicitly.
 */

type ValidateFn = (
    input: unknown
) => Promise<{ issues?: unknown }> | { issues?: unknown }

interface StandardSchemaLike {
    '~standard': { validate: ValidateFn }
}

interface BuiltContract {
    '~orpc': { inputSchemas?: readonly unknown[] }
}

/** The schema the running handler validates with — not a local copy. */
function contractInputSchema(contract: BuiltContract): StandardSchemaLike {
    const schema = contract['~orpc'].inputSchemas?.[0] as
        StandardSchemaLike | undefined
    if (schema === undefined) {
        throw new Error('the contract declares no input schema')
    }
    return schema
}

const zeroInputGets: { name: string; contract: BuiltContract }[] = [
    {
        name: 'aiStatusContract GET /ai/status',
        contract: aiStatusContract,
    },
    {
        name: 'aiControlContract GET /ai/control',
        contract: aiControlContract,
    },
    {
        name: 'billingMetaGetContract GET /meta',
        contract: billingMetaGetContract,
    },
    {
        name: 'billingCostCentreListContract GET /cost-centres',
        contract: billingCostCentreListContract,
    },
    {
        name: 'billingBudgetListContract GET /budgets',
        contract: billingBudgetListContract,
    },
    {
        name: 'billingAccountGetContract GET /account',
        contract: billingAccountGetContract,
    },
    {
        name: 'billingAccountPaymentMethodsContract GET /account/payment-methods',
        contract: billingAccountPaymentMethodsContract,
    },
    {
        name: 'billingSubscriptionGetContract GET /subscription',
        contract: billingSubscriptionGetContract,
    },
    {
        name: 'bffSsoProviderListContract GET /identity-sso/providers',
        contract: bffSsoProviderListContract,
    },
    {
        name: 'bffSsoPublicProvidersContract GET /identity-sso/public/providers',
        contract: bffSsoPublicProvidersContract,
    },
    {
        name: 'bffScimTokenListContract GET /identity-sso/scim-tokens',
        contract: bffScimTokenListContract,
    },
    {
        name: 'networkReachabilityContract GET /network/reachability',
        contract: networkReachabilityContract,
    },
    {
        name: 'setupContract.getPostSetupVerificationStream GET /post-setup/verification/stream',
        contract: setupContract.getPostSetupVerificationStream,
    },
    {
        name: 'templateListRegistryManifestsContract GET /registry/manifests',
        contract: templateListRegistryManifestsContract,
    },
]

describe('zero-input GET contracts', () => {
    for (const { name, contract } of zeroInputGets) {
        it(`${name} accepts the empty query the OpenAPI codec sends`, async () => {
            const schema = contractInputSchema(contract)
            const result = await schema['~standard'].validate({})
            expect(result).not.toHaveProperty('issues')
        })
    }
})
