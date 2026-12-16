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

const regionSchema = z.object({
    slug: z.string(),
    name: z.string(),
    city: z.string().nullable().default(null),
    country: z.string().nullable().default(null),
    available: z.boolean().default(true),
})

const sizeSchema = z.object({
    slug: z.string(),
    memory: z.number(),
    vcpus: z.number(),
    disk: z.number(),
    price_monthly: z.number().nullable().default(null),
    description: z.string().default(''),
    regions: z.array(z.string()).default([]),
})

const imageSchema = z.object({
    id: z.number(),
    name: z.string(),
    slug: z.string().nullable().default(null),
    description: z.string().default(''),
    distribution: z.string().default(''),
    architectures: z.array(z.string()).default([]),
})

const dropletSchema = z.object({
    id: z.number(),
    name: z.string(),
    status: z.string(),
    created_at: z.string().nullable().default(null),
    tags: z.array(z.string()).default([]),
    region: z.object({ slug: z.string() }).optional(),
    size_slug: z.string().optional(),
    image: z
        .object({
            slug: z.string().nullable().default(null),
            name: z.string().nullable().default(null),
        })
        .nullable()
        .optional(),
    networks: z
        .object({
            v4: z
                .array(
                    z.object({
                        ip_address: z.string(),
                        type: z.string(),
                    })
                )
                .default([]),
            v6: z
                .array(
                    z.object({
                        ip_address: z.string(),
                        type: z.string(),
                    })
                )
                .default([]),
        })
        .default({ v4: [], v6: [] }),
})

/** DigitalOcean tags have no value: the platform's label map becomes the tag names. */
function tagsOf(labels: Readonly<Record<string, string>>): string[] {
    return Object.keys(labels)
}

function ownershipOf(tags: readonly string[]): Record<string, string> {
    return Object.fromEntries(tags.map((tag) => [tag, 'true']))
}

function firstPublic(
    entries: readonly { ip_address: string; type: string }[]
): string | null {
    return entries.find((entry) => entry.type === 'public')?.ip_address ?? null
}

function toServer(raw: z.infer<typeof dropletSchema>): CloudProviderServer {
    return {
        providerId: String(raw.id),
        name: raw.name,
        status: raw.status,
        ipv4: firstPublic(raw.networks.v4),
        ipv6: firstPublic(raw.networks.v6),
        ownership: ownershipOf(raw.tags),
        region: raw.region?.slug ?? null,
        size: raw.size_slug ?? null,
        image: raw.image?.slug ?? raw.image?.name ?? null,
        createdAt: raw.created_at,
    }
}

/**
 * DigitalOcean API adapter (`https://api.digitalocean.com/v2`).
 *
 * DigitalOcean calls ownership metadata `tags`, and tags have no value part: the platform's
 * label map is sent as tag names, and read back as `{ [tag]: 'true' }` so ownership checks use
 * the same shape as Hetzner labels.
 */
export class DigitalOceanCloudApi implements CloudProviderApi {
    private readonly http: ProviderHttpClient

    constructor(options: {
        readonly token: string
        readonly fetchImpl?: typeof fetch
        readonly baseUrl?: string
    }) {
        this.http = new ProviderHttpClient({
            baseUrl: options.baseUrl ?? 'https://api.digitalocean.com/v2',
            token: options.token,
            fetchImpl: options.fetchImpl ?? globalThis.fetch,
            providerLabel: 'DigitalOcean',
        })
    }

    async validateToken(): Promise<void> {
        // `/account` proves the token authenticates and needs no droplet read scope.
        await this.http.request('/account')
    }

    async listRegions(): Promise<CloudProviderRegion[]> {
        const body = z
            .object({ regions: z.array(regionSchema) })
            .parse(await this.http.request('/regions?per_page=200'))
        return body.regions.map((region) => ({
            id: region.slug,
            name: region.name,
            city: region.city,
            country: region.country,
            available: region.available,
        }))
    }

    async listSizes(region: string | undefined): Promise<CloudProviderSize[]> {
        const body = z
            .object({ sizes: z.array(sizeSchema) })
            .parse(await this.http.request('/sizes?per_page=200'))
        return body.sizes
            .filter(
                (size) => region === undefined || size.regions.includes(region)
            )
            .map((size) => ({
                id: size.slug,
                name: size.slug,
                description:
                    size.description.length === 0 ? null : size.description,
                cpu: size.vcpus,
                memoryMb: size.memory,
                diskGb: size.disk,
                monthlyPrice: size.price_monthly,
            }))
    }

    async listImages(
        _region: string | undefined
    ): Promise<CloudProviderImage[]> {
        const body = z
            .object({ images: z.array(imageSchema) })
            .parse(
                await this.http.request(
                    '/images?type=distribution&per_page=200'
                )
            )
        return body.images.map((image) => ({
            id: image.slug ?? String(image.id),
            name: image.name,
            description:
                image.description.length === 0 ? null : image.description,
            architecture: image.architectures[0] ?? null,
            osFamily:
                image.distribution.length === 0 ? null : image.distribution,
        }))
    }

    async createServer(
        request: CloudCreateServerRequest
    ): Promise<CloudProviderServer> {
        const body = z.object({ droplet: dropletSchema }).parse(
            await this.http.request('/droplets', {
                method: 'POST',
                body: {
                    name: request.name,
                    region: request.region,
                    size: request.size,
                    image: request.image,
                    ipv6: true,
                    monitoring: true,
                    tags: tagsOf(request.labels),
                    user_data: request.userData,
                    ...(request.sshKeyIds.length === 0
                        ? {}
                        : { ssh_keys: [...request.sshKeyIds] }),
                },
            })
        )
        return toServer(body.droplet)
    }

    async listServers(): Promise<CloudProviderServer[]> {
        const body = z
            .object({ droplets: z.array(dropletSchema) })
            .parse(await this.http.request('/droplets?per_page=200'))
        return body.droplets.map(toServer)
    }

    async getServer(providerServerId: string): Promise<CloudProviderServer> {
        const body = z
            .object({ droplet: dropletSchema })
            .parse(
                await this.http.request(
                    `/droplets/${encodeURIComponent(providerServerId)}`
                )
            )
        return toServer(body.droplet)
    }

    async deleteServer(providerServerId: string): Promise<void> {
        await this.http.request(
            `/droplets/${encodeURIComponent(providerServerId)}`,
            { method: 'DELETE' }
        )
    }
}
