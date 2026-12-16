import { describe, expect, expectTypeOf, it } from 'vitest'

import { AccessPolicy } from '@deployer/nest-effect'
import type { UnmetRequirementsOf } from '@deployer/nest-effect'

import { IdentityReadsPort } from '@/clients/service-clients.clients.port'

import { AlertsModule } from './alerts.module'

/**
 * The module must be importable by the BFF root without leaving an unresolved
 * Effect requirement behind. `AccessPolicy` is the one expected entry: the root
 * gates it with the globally-provided access module, exactly like every other
 * screen module. Anything else here would surface as `Missing<[…]>` only after
 * the one-line wiring was added.
 */
type Unmet = (typeof AlertsModule)[typeof UnmetRequirementsOf]
type UnmetServices = Unmet extends [unknown, infer Services] ? Services : never

describe('AlertsModule', () => {
    it('leaves only the globally-provided access policy and identity port unresolved', () => {
        expectTypeOf<UnmetServices>().toEqualTypeOf<
            AccessPolicy | IdentityReadsPort
        >()
        expect(true).toBe(true)
    })
})
