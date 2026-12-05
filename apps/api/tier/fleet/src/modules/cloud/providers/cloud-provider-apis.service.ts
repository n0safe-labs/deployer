import { Context } from 'effect'

import { DigitalOceanCloudApi } from './digitalocean-cloud.api'
import { HetznerCloudApi } from './hetzner-cloud.api'

import type {
    CloudProviderApi,
    CloudProviderKind,
} from './cloud-provider.types'

/**
 * Builds the adapter for one account's token.
 *
 * This is the seam the tests substitute: the services only ever see `CloudProviderApi`, so a
 * fake adapter proves the service side without reaching a provider.
 */
export type CloudProviderApisShape = {
    readonly forToken: (
        provider: CloudProviderKind,
        apiToken: string
    ) => CloudProviderApi
}

export class CloudProviderApis extends Context.Service<
    CloudProviderApis,
    CloudProviderApisShape
>()('fleet/CloudProviderApis') {
    static readonly live = class CloudProviderApisImpl implements CloudProviderApisShape {
        constructor(
            private readonly fetchImpl: typeof fetch = globalThis.fetch
        ) {}

        forToken(
            provider: CloudProviderKind,
            apiToken: string
        ): CloudProviderApi {
            switch (provider) {
                case 'hetzner':
                    return new HetznerCloudApi({
                        token: apiToken,
                        fetchImpl: this.fetchImpl,
                    })
                case 'digitalocean':
                    return new DigitalOceanCloudApi({
                        token: apiToken,
                        fetchImpl: this.fetchImpl,
                    })
            }
        }
    }
}
