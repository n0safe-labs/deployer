/**
 * What every cloud provider adapter must answer, expressed in provider-neutral terms.
 *
 * The fields are the ones the provisioning service needs to create, reconcile and destroy a
 * machine. A provider's own vocabulary (`server_type`, `droplet`, …) stays inside its adapter.
 */
export type CloudProviderKind = 'hetzner' | 'digitalocean'

export type CloudProviderRegion = {
    readonly id: string
    readonly name: string
    readonly city: string | null
    readonly country: string | null
    readonly available: boolean
}

export type CloudProviderSize = {
    readonly id: string
    readonly name: string
    readonly description: string | null
    readonly cpu: number
    readonly memoryMb: number
    readonly diskGb: number
    readonly monthlyPrice: number | null
}

export type CloudProviderImage = {
    readonly id: string
    readonly name: string
    readonly description: string | null
    readonly architecture: string | null
    readonly osFamily: string | null
}

export type CloudProviderServer = {
    readonly providerId: string
    readonly name: string
    /** The provider's own state (`running`, `active`, `off`, …), kept verbatim. */
    readonly status: string
    readonly ipv4: string | null
    readonly ipv6: string | null
    /** Provider labels/tags, whichever the provider calls them. Ownership is checked here. */
    readonly ownership: Readonly<Record<string, string>>
    /** Provider region/size/image labels when the listing reports them; null otherwise. */
    readonly region?: string | null
    readonly size?: string | null
    readonly image?: string | null
    readonly createdAt: string | null
}

export type CloudCreateServerRequest = {
    readonly name: string
    readonly region: string
    readonly size: string
    readonly image: string
    readonly sshKeyIds: readonly string[]
    readonly labels: Readonly<Record<string, string>>
    /** The cloud-init document. It contains the swarm worker token; never log or persist it. */
    readonly userData: string
}

/** What one adapter can do. Every method fails with `CloudProviderError`. */
export type CloudProviderApi = {
    readonly validateToken: () => Promise<void>
    readonly listRegions: () => Promise<CloudProviderRegion[]>
    readonly listSizes: (
        region: string | undefined
    ) => Promise<CloudProviderSize[]>
    readonly listImages: (
        region: string | undefined
    ) => Promise<CloudProviderImage[]>
    readonly createServer: (
        request: CloudCreateServerRequest
    ) => Promise<CloudProviderServer>
    readonly listServers: () => Promise<CloudProviderServer[]>
    readonly getServer: (
        providerServerId: string
    ) => Promise<CloudProviderServer>
    readonly deleteServer: (providerServerId: string) => Promise<void>
}
