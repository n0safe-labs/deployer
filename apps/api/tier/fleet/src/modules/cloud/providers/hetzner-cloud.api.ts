import { z } from 'zod/v4'

import { ProviderHttpClient } from './provider-http.client'

import type {
    CloudCreateServerRequest,
    CloudProviderApi,
    CloudProviderImage,
    CloudProviderRegion,
    CloudProviderServer,
    CloudProviderSize,
} from './cloud-provider.types'

const locationSchema = z.object({
    id: z.number(),
    name: z.string(),
    description: z.string().default(''),
    country: z.string().default(''),
    city: z.string().default(''),
})

const priceSchema = z
    .object({
        price_monthly: z
            .object({ gross: z.string(), net: z.string() })
            .optional(),
    })
    .optional()

const serverTypeSchema = z.object({
    id: z.number(),
    name: z.string(),
    description: z.string().default(''),
    cores: z.number(),
    memory: z.number(),
    disk: z.number(),
    prices: z.array(priceSchema).default([]),
})

const imageSchema = z.object({
    id: z.number(),
    name: z.string().nullable(),
    description: z.string().default(''),
    architecture: z.string().nullable().default(null),
    os_flavor: z.string().nullable().default(null),
})

const serverSchema = z.object({
    id: z.number(),
    name: z.string(),
    status: z.string(),
    created: z.string().nullable().default(null),
    labels: z.record(z.string(), z.string()).default({}),
    server_type: z.object({ name: z.string() }).optional(),
    datacenter: z
        .object({ location: z.object({ name: z.string() }) })
        .optional(),
    image: z.object({ name: z.string().nullable() }).nullable().optional(),
    public_net: z
        .object({
            ipv4: z.object({ ip: z.string() }).nullable().optional(),
            ipv6: z.object({ ip: z.string() }).nullable().optional(),
        })
        .nullable()
        .optional(),
})

const locationsResponseSchema = z.object({
    locations: z.array(locationSchema),
})
const serverTypesResponseSchema = z.object({
    server_types: z.array(serverTypeSchema),
})
const imagesResponseSchema = z.object({ images: z.array(imageSchema) })
const serversResponseSchema = z.object({ servers: z.array(serverSchema) })

function toServer(raw: z.infer<typeof serverSchema>): CloudProviderServer {
    return {
        providerId: String(raw.id),
        name: raw.name,
        status: raw.status,
        ipv4: raw.public_net?.ipv4?.ip ?? null,
        ipv6: raw.public_net?.ipv6?.ip ?? null,
        ownership: raw.labels,
        region: raw.datacenter?.location.name ?? null,
        size: raw.server_type?.name ?? null,
        image: raw.image?.name ?? null,
        createdAt: raw.created,
    }
}

function monthlyPrice(
    prices: z.infer<typeof serverTypeSchema>['prices'],
    region: string | undefined
): number | null {
    const candidates =
        region === undefined
            ? prices
            : prices.filter((entry) => {
                  const record = entry as { location?: string } | undefined
                  return record?.location === region
              })
    const price = (candidates[0] ?? prices[0])?.price_monthly?.gross
    if (price === undefined) return null
    const value = Number(price)
    return Number.isFinite(value) ? value : null
}

/**
 * Hetzner Cloud API adapter (`https://api.hetzner.cloud/v1`).
 *
 * The token is sent as a bearer header. Labels are Hetzner's own `labels` map; the platform's
 * ownership labels are written there and read back verbatim.
 */
export class HetznerCloudApi implements CloudProviderApi {
    private readonly http: ProviderHttpClient

    constructor(options: {
        readonly token: string
        readonly fetchImpl?: typeof fetch
        readonly baseUrl?: string
    }) {
        this.http = new ProviderHttpClient({
            baseUrl: options.baseUrl ?? 'https://api.hetzner.cloud/v1',
            token: options.token,
            fetchImpl: options.fetchImpl ?? globalThis.fetch,
            providerLabel: 'Hetzner Cloud',
        })
    }

    async validateToken(): Promise<void> {
        await this.http.request('/locations?per_page=1')
    }

    async listRegions(): Promise<CloudProviderRegion[]> {
        const body = locationsResponseSchema.parse(
            await this.http.request('/locations?per_page=100')
        )
        return body.locations.map((location) => ({
            id: location.name,
            name: location.description || location.name,
            city: location.city.length === 0 ? null : location.city,
            country: location.country.length === 0 ? null : location.country,
            available: true,
        }))
    }

    async listSizes(region: string | undefined): Promise<CloudProviderSize[]> {
        const body = serverTypesResponseSchema.parse(
            await this.http.request('/server_types?per_page=100')
        )
        return body.server_types.map((size) => ({
            id: size.name,
            name: size.name,
            description:
                size.description.length === 0 ? null : size.description,
            cpu: size.cores,
            memoryMb: Math.round(size.memory * 1024),
            diskGb: size.disk,
            monthlyPrice: monthlyPrice(size.prices, region),
        }))
    }

    async listImages(
        _region: string | undefined
    ): Promise<CloudProviderImage[]> {
        const body = imagesResponseSchema.parse(
            await this.http.request('/images?type=system&per_page=100')
        )
        return body.images.map((image) => ({
            id: image.name ?? String(image.id),
            name: image.name ?? String(image.id),
            description:
                image.description.length === 0 ? null : image.description,
            architecture: image.architecture,
            osFamily: image.os_flavor,
        }))
    }

    async createServer(
        request: CloudCreateServerRequest
    ): Promise<CloudProviderServer> {
        const body = z.object({ server: serverSchema }).parse(
            await this.http.request('/servers', {
                method: 'POST',
                body: {
                    name: request.name,
                    server_type: request.size,
                    image: request.image,
                    location: request.region,
                    start_after_create: true,
                    labels: request.labels,
                    user_data: request.userData,
                    ...(request.sshKeyIds.length === 0
                        ? {}
                        : { ssh_keys: [...request.sshKeyIds] }),
                },
            })
        )
        return toServer(body.server)
    }

    async listServers(): Promise<CloudProviderServer[]> {
        const body = serversResponseSchema.parse(
            await this.http.request('/servers?per_page=100')
        )
        return body.servers.map(toServer)
    }

    async getServer(providerServerId: string): Promise<CloudProviderServer> {
        const body = z
            .object({ server: serverSchema })
            .parse(
                await this.http.request(
                    `/servers/${encodeURIComponent(providerServerId)}`
                )
            )
        return toServer(body.server)
    }

    async deleteServer(providerServerId: string): Promise<void> {
        await this.http.request(
            `/servers/${encodeURIComponent(providerServerId)}`,
            { method: 'DELETE' }
        )
    }
}
