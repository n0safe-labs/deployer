import { describe, expect, it } from 'vitest'

import {
    DNS_PROVIDER_CAPABILITIES,
    dnsProviderCapability,
    missingCredentialFields,
    redactSecrets,
    supportedDnsProviderTypes,
} from './dns-provider-capabilities'
import { DnsProviderRegistryService } from './dns-provider-registry.service'

describe('DNS provider capabilities', () => {
    it('covers exactly the provider adapters the registry serves', async () => {
        const registry = new DnsProviderRegistryService.live()
        const registered = await (
            await import('effect')
        ).Effect.runPromise(registry.listProviderTypes())
        expect(supportedDnsProviderTypes().sort()).toEqual(
            [...registered].sort()
        )
        expect(Object.keys(DNS_PROVIDER_CAPABILITIES).sort()).toEqual(
            [...registered].sort()
        )
    })

    it('knows required fields per provider and refuses unsupported types', () => {
        const cloudflare = dnsProviderCapability(' CloudFlare ')
        const route53 = dnsProviderCapability('route53')
        expect(cloudflare?.requiredCredentialFields).toEqual(['apiToken'])
        expect(route53?.requiredCredentialFields).toEqual([
            'accessKeyId',
            'secretAccessKey',
        ])
        expect(dnsProviderCapability('gandi')).toBeNull()
        expect(
            missingCredentialFields(route53!, {
                accessKeyId: 'AKIA',
                secretAccessKey: '',
            })
        ).toEqual(['secretAccessKey'])
    })

    it('masks secrets and redacts them from upstream error messages', () => {
        expect(
            redactSecrets('failed for token cf-secret-1234', ['cf-secret-1234'])
        ).toBe('failed for token ****1234')
        expect(redactSecrets('no secret here', ['x'])).toBe('no secret here')
    })
})
