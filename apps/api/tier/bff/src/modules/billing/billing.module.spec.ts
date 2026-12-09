import { describe, expect, it } from 'vitest'

import { BillingModule } from './billing.module'

describe('BillingModule', () => {
    it('declares the four billing controllers and its Effect services', () => {
        const controllers = Reflect.getMetadata(
            'controllers',
            BillingModule
        ) as readonly unknown[]
        const providers = Reflect.getMetadata(
            'providers',
            BillingModule
        ) as readonly unknown[]

        expect(controllers).toHaveLength(4)
        expect(providers).toHaveLength(9)
    })
})
