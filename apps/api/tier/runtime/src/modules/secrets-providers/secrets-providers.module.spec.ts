import { afterEach, describe, expect, it } from 'vitest'

import { registerExternalSecretProviders } from './external-secret-reference'
import { SecretsProviderProbe } from './secrets-provider.probe'
import { SecretsProviderReferenceIndex } from './secrets-provider.reference-index'
import { SecretsProviders } from './secrets-provider.service'
import { SecretsProviderStore } from './secrets-provider.store'
import { SecretsProvidersModule } from './secrets-providers.module'

type Provider = {
    readonly provide?: unknown
    readonly useClass?: unknown
    readonly useFactory?: unknown
    readonly inject?: unknown
}

const providers =
    (Reflect.getMetadata('providers', SecretsProvidersModule) as
        readonly Provider[] | undefined) ?? []

const providerFor = (token: unknown): Provider | undefined =>
    providers.find((entry) => entry.provide === token)

afterEach(() => {
    registerExternalSecretProviders([])
})

describe('SecretsProvidersModule wiring', () => {
    it('provides every store/probe/index with its live class or peer factory', () => {
        for (const tag of [SecretsProviderStore, SecretsProviderProbe]) {
            expect(providerFor(tag)).toEqual({
                provide: tag,
                useClass: tag.live,
            })
        }
        const index = providerFor(SecretsProviderReferenceIndex)
        expect(index?.useFactory).toEqual(expect.any(Function))
        expect(index?.inject).toBeDefined()
    })

    it('builds the console service with the database the resolver needs', () => {
        const entry = providerFor(SecretsProviders)
        expect(entry?.useFactory).toEqual(expect.any(Function))
        expect(entry?.inject).toBeDefined()
        expect(
            new SecretsProviders.live(
                {} as never,
                new SecretsProviderProbe.live()
            )
        ).toBeInstanceOf(SecretsProviders.live)
    })

    it('exports the tags the runtime and the resolver use', () => {
        const exports =
            (Reflect.getMetadata('exports', SecretsProvidersModule) as
                readonly unknown[] | undefined) ?? []
        expect(exports).toEqual(
            expect.arrayContaining([
                SecretsProviderStore,
                SecretsProviderProbe,
                SecretsProviderReferenceIndex,
                SecretsProviders,
            ])
        )
    })
})
