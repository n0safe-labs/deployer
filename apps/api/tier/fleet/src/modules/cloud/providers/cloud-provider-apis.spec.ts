import {
    createServer as createHttpServer,
    type IncomingMessage,
    type ServerResponse,
} from 'node:http'

import { afterEach, describe, expect, it } from 'vitest'

import { CloudProviderError } from './cloud-provider.error'
import { DigitalOceanCloudApi } from './digitalocean-cloud.api'
import { HetznerCloudApi } from './hetzner-cloud.api'

type Seen = {
    method: string
    url: string
    authorization: string | undefined
    body: unknown
}

type FakeApi = {
    baseUrl: string
    seen: Seen[]
    close: () => Promise<void>
}

const open: FakeApi[] = []

async function fakeApi(
    handler: (
        seen: Seen,
        request: IncomingMessage,
        response: ServerResponse
    ) => void
): Promise<FakeApi> {
    const seen: Seen[] = []
    const server = createHttpServer((request, response) => {
        let raw = ''
        request.on('data', (chunk) => {
            raw += String(chunk)
        })
        request.on('end', () => {
            const entry: Seen = {
                method: request.method ?? 'GET',
                url: request.url ?? '/',
                authorization: request.headers.authorization,
                body: raw.length === 0 ? null : JSON.parse(raw),
            }
            seen.push(entry)
            handler(entry, request, response)
        })
    })
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
    const address = server.address()
    if (address === null || typeof address === 'string') {
        throw new Error('the fake API did not bind a port')
    }
    const fake: FakeApi = {
        baseUrl: `http://127.0.0.1:${String(address.port)}`,
        seen,
        close: () =>
            new Promise<void>((resolve, reject) => {
                server.close((error) => {
                    if (error !== undefined) reject(error)
                    else resolve()
                })
            }),
    }
    open.push(fake)
    return fake
}

function json(response: ServerResponse, status: number, body: unknown): void {
    response.writeHead(status, { 'content-type': 'application/json' })
    response.end(JSON.stringify(body))
}

afterEach(async () => {
    await Promise.all(open.splice(0).map((fake) => fake.close()))
})

const TOKEN = 'super-secret-token-value'

describe('HetznerCloudApi', () => {
    it('validates the token with a bearer request and never puts it in the URL', async () => {
        const fake = await fakeApi((_seen, _request, response) => {
            json(response, 200, { locations: [] })
        })
        const api = new HetznerCloudApi({ token: TOKEN, baseUrl: fake.baseUrl })
        await api.validateToken()
        expect(fake.seen[0]).toMatchObject({
            method: 'GET',
            url: '/locations?per_page=1',
            authorization: `Bearer ${TOKEN}`,
        })
        expect(fake.seen[0]?.url).not.toContain(TOKEN)
    })

    it('creates a server with the provider fields and the platform ownership labels', async () => {
        const fake = await fakeApi((seen, _request, response) => {
            expect(seen.method).toBe('POST')
            expect(seen.url).toBe('/servers')
            json(response, 201, {
                server: {
                    id: 42,
                    name: 'node-1',
                    status: 'running',
                    created: '2026-12-05T10:00:00Z',
                    labels: {
                        'deployer-managed': 'true',
                        'deployer-server-local-1': 'true',
                    },
                    public_net: {
                        ipv4: { ip: '203.0.113.5' },
                        ipv6: { ip: '2001:db8::5' },
                    },
                },
            })
        })
        const api = new HetznerCloudApi({ token: TOKEN, baseUrl: fake.baseUrl })
        const server = await api.createServer({
            name: 'node-1',
            region: 'fsn1',
            size: 'cx22',
            image: 'ubuntu-24.04',
            sshKeyIds: ['key-1'],
            labels: {
                'deployer-managed': 'true',
                'deployer-server-local-1': 'true',
            },
            userData: '#cloud-config\n',
        })
        expect(fake.seen[0]?.body).toMatchObject({
            name: 'node-1',
            server_type: 'cx22',
            image: 'ubuntu-24.04',
            location: 'fsn1',
            ssh_keys: ['key-1'],
            labels: {
                'deployer-managed': 'true',
                'deployer-server-local-1': 'true',
            },
            user_data: '#cloud-config\n',
            start_after_create: true,
        })
        expect(server).toMatchObject({
            providerId: '42',
            status: 'running',
            ipv4: '203.0.113.5',
            ipv6: '2001:db8::5',
        })
    })

    it('maps a 401 to an unauthorized provider error without the token in the message', async () => {
        const fake = await fakeApi((_seen, _request, response) => {
            json(response, 401, { error: { message: 'unauthorized' } })
        })
        const api = new HetznerCloudApi({ token: TOKEN, baseUrl: fake.baseUrl })
        await expect(api.validateToken()).rejects.toMatchObject({
            kind: 'unauthorized',
            status: 401,
        })
        try {
            await api.validateToken()
        } catch (error) {
            expect(error).toBeInstanceOf(CloudProviderError)
            expect((error as Error).message).not.toContain(TOKEN)
        }
    })
})

describe('DigitalOceanCloudApi', () => {
    it('validates through /account', async () => {
        const fake = await fakeApi((_seen, _request, response) => {
            json(response, 200, { account: { uuid: 'a' } })
        })
        const api = new DigitalOceanCloudApi({
            token: TOKEN,
            baseUrl: fake.baseUrl,
        })
        await api.validateToken()
        expect(fake.seen[0]).toMatchObject({
            method: 'GET',
            url: '/account',
            authorization: `Bearer ${TOKEN}`,
        })
    })

    it('sends label keys as tags and reads the droplet networks back', async () => {
        const fake = await fakeApi((seen, _request, response) => {
            expect(seen.method).toBe('POST')
            expect(seen.url).toBe('/droplets')
            json(response, 202, {
                droplet: {
                    id: 99,
                    name: 'node-1',
                    status: 'new',
                    created_at: '2026-12-05T10:00:00Z',
                    tags: ['deployer-managed', 'deployer-server-local-1'],
                    networks: {
                        v4: [
                            {
                                ip_address: '203.0.113.9',
                                type: 'public',
                            },
                        ],
                        v6: [
                            {
                                ip_address: '2001:db8::9',
                                type: 'public',
                            },
                        ],
                    },
                },
            })
        })
        const api = new DigitalOceanCloudApi({
            token: TOKEN,
            baseUrl: fake.baseUrl,
        })
        const droplet = await api.createServer({
            name: 'node-1',
            region: 'fra1',
            size: 's-1vcpu-1gb',
            image: 'ubuntu-24-04-x64',
            sshKeyIds: ['key-1'],
            labels: {
                'deployer-managed': 'true',
                'deployer-server-local-1': 'true',
            },
            userData: '#cloud-config\n',
        })
        expect(fake.seen[0]?.body).toMatchObject({
            name: 'node-1',
            region: 'fra1',
            size: 's-1vcpu-1gb',
            image: 'ubuntu-24-04-x64',
            ssh_keys: ['key-1'],
            tags: ['deployer-managed', 'deployer-server-local-1'],
            user_data: '#cloud-config\n',
            ipv6: true,
        })
        expect(droplet).toMatchObject({
            providerId: '99',
            status: 'new',
            ipv4: '203.0.113.9',
            ipv6: '2001:db8::9',
            ownership: {
                'deployer-managed': 'true',
                'deployer-server-local-1': 'true',
            },
        })
    })

    it('lists every droplet so reconcile and adoption can inspect unowned machines', async () => {
        const fake = await fakeApi((_seen, _request, response) => {
            json(response, 200, { droplets: [] })
        })
        const api = new DigitalOceanCloudApi({
            token: TOKEN,
            baseUrl: fake.baseUrl,
        })
        await api.listServers()
        expect(fake.seen[0]?.url).toBe('/droplets?per_page=200')
    })
})
