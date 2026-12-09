import { Effect } from 'effect'
import { describe, expect, it } from 'vitest'

import { DnsProviderRegistryService } from './dns-provider-registry.service'

describe('DnsProviderRegistryService', () => {
    it('registers the Cloudflare and Route 53 adapters', async () => {
        const registry = new DnsProviderRegistryService.live()
        const types = await Effect.runPromise(registry.listProviderTypes())
        expect(types).toEqual(['cloudflare', 'route53'])
    })
})
