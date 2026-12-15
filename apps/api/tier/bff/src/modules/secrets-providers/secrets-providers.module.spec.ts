import { describe, expect, it } from 'vitest'

import { ServiceClientRegistry } from '@/clients/service-registry'

import { SecretsProvidersClientsPort } from './secrets-providers.clients.port'
import { SecretsProvidersModule } from './secrets-providers.module'

type Provider = {
    readonly provide?: unknown
    readonly useExisting?: unknown
    readonly useFactory?: () => unknown
}

const providers =
    (Reflect.getMetadata('providers', SecretsProvidersModule) as
        readonly Provider[] | undefined) ?? []

describe('SecretsProvidersModule wiring', () => {
    it('builds its own registry so a live probe is not cut by the row deadline', () => {
        const entry = providers.find(
            (provider) => provider.provide === SecretsProvidersClientsPort
        )
        expect(entry?.useExisting).toBeUndefined()
        expect(entry?.useFactory).toEqual(expect.any(Function))
        expect(entry?.useFactory?.()).toBeInstanceOf(ServiceClientRegistry)
    })
})
